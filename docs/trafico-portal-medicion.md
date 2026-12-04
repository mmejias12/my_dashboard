# Tráfico y latencia del portal Redlink — cómo se mide

Diciembre 2026. Uraniz factura 10,4 TB de tráfico del servidor del portal y se
señala a la aplicación de REDTEC; en paralelo se reporta el portal "lento".
Este documento fija **cómo se mide cada una de las dos cosas**, que son
distintas y conviene no mezclar.

| | Qué es | Dónde se mide |
|---|---|---|
| **Tráfico** | volumen de datos bajados del portal | contador de bytes en `api/shared/redlink-fetch.js` |
| **Lentitud** | tiempo que tarda el portal en responder | `scripts/sonda-portal.js` |
| **Sesiones** | estado acumulado en Keycloak | consola del portal + `estadoToken()` |

---

## 1. Lo que encontramos de nuestro lado (3-dic-2026)

En la consola de Keycloak (realm Redtec → Sessions), el usuario `mmesias`
abría **una sesión SSO nueva cada minuto**, todo el día, desde varias IP a la
vez — tres sesiones en 50 segundos a las 9:41. Ninguna se cerraba. De
comparación, `sapuser` abría una cada 5 minutos desde la misma IP.

La causa eran tres cosas nuestras, las tres en `redlink-fetch.js`:

1. cada renovación repetía `grant_type=password`. En Keycloak **eso abre una
   sesión nueva**; el `refresh_token` renueva la misma.
2. nunca se llamaba al logout, así que cada sesión quedaba viva hasta expirar.
3. la caché del token vivía en una variable de módulo, o sea **por proceso**:
   la Function escala y cada instancia hacía su propio login.

Corregido: renovación por `refresh_token`, candado para que N llamadas en
paralelo no abran N sesiones, y `cerrarSesion()` al terminar los procesos que
terminan (backfill, rollups).

**Esto no explica los 10,4 TB.** Una respuesta de token son ~2 KB; aun a una
por minuto son ~90 MB al mes. Es carga de *estado*, no de *volumen*. Son dos
problemas separados y mezclarlos es la forma más rápida de perder la discusión.

---

## 2. Tráfico: cuánto baja REDTEC, medido

`consultarRedlink()` ahora devuelve `bytes` y `bytesRed` por tramo y en total,
y `backfill-operaciones.js` lo imprime al final de cada corrida:

```
  Bajado  : 41,3 MB de JSON  ·  3,8 MB por el cable (comprimido)
```

Las dos cifras **no son lo mismo y la diferencia importa**:

- `bytes` — el JSON ya descomprimido, que es lo que parseamos.
- `bytesRed` — el `content-length`, o sea **lo que viajó por el cable**.
  La facturación de tráfico se hace sobre esto.

Se cuentan también los cuerpos de error y los 401, porque también viajaron.
Si hubo reintentos, los bytes **suman**: el portal mandó el cuerpo más de una
vez y eso también se facturó. Medir sólo el intento bueno sería subestimar
justo en el caso que nos conviene.

**Para tener el número de un día**: sumar la línea `Bajado` de las corridas del
día (8 de intradía + 3 del nocturno). Una estimación previa, hecha sobre una
sola medición de `/api/ops` (178.423 filas = 193,5 MB), daba del orden de
**0,5 GB/día ≈ 17 GB/mes**, que contra 10,4 TB es 0,16%. **Esa es una
estimación, no un dato** — el contador la reemplaza por un número real.

---

## 3. Lentitud: la sonda

`scripts/sonda-portal.js` mide cada cuánto y cuánto demora el portal en
responder. **No se autentica**: un request sin token recibe 401, y el tiempo de
ese 401 mide igual la capacidad de respuesta del servidor. Así la sonda no abre
sesión en Keycloak, no consume credenciales, no baja datos y pesa unos cientos
de bytes por muestra — **no puede ser parte del problema que mide**.

Mide por separado DNS, TCP, TLS y TTFB, y de ahí deriva el número que importa:

> **ESPERA = TTFB − conexión.** Lo que tardó *el servidor* en contestar, ya
> descontado el costo de abrir la conexión.

**El TTFB crudo no sirve para comparar orígenes.** Incluye DNS, TCP y TLS, o
sea varios viajes de ida y vuelta por la red: medido desde un runner externo
son cientos de milisegundos, desde la LAN de REDTEC son unos pocos. Comparar
TTFB crudo diría "desde afuera está más lento" **siempre**, por geografía,
aunque el servidor se comporte idéntico — y esa conclusión no resiste una
reunión técnica. La espera sí es comparable: es la misma se mida desde donde se
mida.

### Las dos series, que es donde está el diagnóstico

| Origen | Para qué |
|---|---|
| `redtec-lan` — una máquina dentro de REDTEC | lo que de verdad siente la gente de REDTEC |
| `afuera` — GitHub Actions u otro lado | si está lento también desde afuera, el atraso es **del servidor**, no del enlace de REDTEC |

Cada serie va a su propio archivo (`sonda-portal/<origen>/AAAA-MM.jsonl`) para
que no se pisen, y `--informe` las junta.

### Dejarla corriendo

**Dentro de REDTEC** (Programador de tareas, la misma máquina del cierre
diario, que ya tiene `OS_STORAGE_CONN`):

```
Programa:    node
Argumentos:  scripts/sonda-portal.js --origen redtec-lan --repetir 60 --cada 60
Iniciar en:  <repo>
Repetir:     cada 1 hora
```

Cada corrida toma una hora de muestras, una por minuto; si se cae, la hora
siguiente la levanta sola.

**Desde afuera**: el workflow `sonda-portal.yml`, cuatro veces al día.

### Leerla

```
node scripts/sonda-portal.js --informe
```

Da percentiles —no promedio, que esconde justo los episodios de lentitud— y un
desglose por hora para cruzar con el horario de nuestras corridas:

```
intradía  09:07 11:07 13:07 15:07 17:07 19:07 21:07 23:07 UTC
nocturno  06:13 09:13 11:13 UTC
```

**Cómo se lee el resultado:**

- lentitud concentrada en esas horas → es nuestra carga, hay que bajarla
- lentitud plana todo el día, adentro y afuera → es del servidor
- lenta adentro y rápida afuera → es el enlace de REDTEC, no el portal

---

## 4. Lo que ya está fechado y es verificable

Las corridas de "Operaciones intradía" llevaban días fallando: primero por
`invalid_grant` tras la rotación de credenciales (y **un token rechazado no
abre sesión ni baja un solo byte**), después por el corte de la bajada. Durante
buena parte del período reclamado REDTEC no estaba bajando prácticamente nada
de `formheader/historico`, y el sistema seguía lento. Está en el historial de
Actions con hora exacta.

---

## Pruebas

| Qué | Comprobaciones | Mutaciones |
|---|---|---|
| `scripts/test-redlink-red.js` | 64 | `mutar-redlink-red.js` · 26, las 26 muerden |
| `scripts/test-sonda-portal.js` | 48 | `mutar-sonda-portal.js` · 17, las 17 muerden |

Ninguna toca la red: el cliente de Redlink se prueba con `fetch` doblado y la
sonda contra un servidor local que se levanta y se apaga en la prueba.
