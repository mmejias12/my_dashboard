# ============================================================================
#  backfill/cierre-diario.ps1  ·  M3DATA · el cierre del dia, todos los dias
#
#  ESTE ARCHIVO EMPIEZA CON BOM UTF-8 Y TIENE QUE SEGUIR ASI. powershell.exe
#  (Windows PowerShell 5.1, el que corre en el Programador de tareas) lee un
#  .ps1 sin BOM como CP-1252. Ahi cada "─" se vuelve tres bytes, y uno de
#  ellos es una comilla tipografica que PowerShell acepta como delimitador de
#  cadena. La linea del banner trae 34 rayas DENTRO de comillas: por ser par
#  la cadena cerraba igual y el script parseaba de pura suerte, imprimiendo
#  basura. Una raya mas o una menos y el cierre deja de correr, con un error
#  que apunta a cualquier otra linea. Si el editor ofrece "UTF-8 sin BOM",
#  no lo uses aca.
#
#  POR QUE ESTE ARCHIVO Y NO UN WORKFLOW DE GITHUB. Medido el 25-10-2026:
#  el Service Layer de SAP NO contesta desde un runner de GitHub. Tres rutas,
#  120 segundos de timeout cada una, sin ECONNREFUSED y sin ENOTFOUND — el
#  DNS resuelve y la conexion queda colgada, que es la firma de un firewall
#  que descarta en silencio. En el mismo rato, la Azure Function de REDTEC
#  hizo login contra ese mismo host y puerto en 1,6 segundos. O sea: no es
#  caida, no son credenciales, es filtro por IP. Las IPs de Azure estan
#  permitidas; las de GitHub no.
#  CONSECUENCIA: el cierre corre donde SAP si contesta — una maquina de
#  REDTEC — y empuja el resultado al repositorio. El workflow de GitHub queda
#  solo para corridas manuales, por si algun dia se abre el acceso.
#
#  QUE HACE, en nueve pasos:
#    1. re-extrae el mes en curso de SAP          (los documentos del dia)
#    2. lee el saldo vivo por bodega de SAP       (el ancla, sin semilla)
#    3. arma el json de RETAIL y el de CLIENTES   (nivel por socio + cierres)
#    4. arma la distribucion diaria de planta     (bodega por bodega, dia a dia)
#    5. arma el cuadre del pool                   (conceptos, ancla y saldos)
#    6. arma el tablero                            (la pagina que ve gerencia)
#    7. arma el cockpit del pool
#    8. guarda una copia fechada                  (la memoria del dia)
#    9. commitea y empuja                          (para que el sitio lo vea)
#
#  POR QUE LA COPIA FECHADA. El nivel a una fecha medido hoy y medido ayer
#  tienen que dar lo mismo: el cierre del 23 es la apertura del 24, por
#  construccion. Si alguna vez difieren, entre las dos mediciones se posteo un
#  documento con fecha vieja. Ese numero NO lo puede ver una consulta en vivo
#  a SAP —que siempre devuelve la verdad de ahora, sin memoria— y es lo unico
#  que el tablero sabe y la lectura directa no.
#
#  LAS CREDENCIALES NO VAN ACA. Se leen del entorno de la tarea programada.
#  Si falta alguna, el script para y dice cual, nunca su valor.
#
#  COMO DEJARLO CORRIENDO (Programador de tareas de Windows):
#    Programa:    powershell.exe
#    Argumentos:  -NoProfile -ExecutionPolicy Bypass -File "<repo>\backfill\cierre-diario.ps1"
#    Iniciar en:  <repo>
#    Hora:        05:17, de lunes a sabado (antes de la reunion de las 8:30)
#    Marcar "Ejecutar aunque el usuario no haya iniciado sesion" solo si las
#    credenciales de SAP estan en variables de entorno de MAQUINA, no de
#    usuario; si no, la tarea arranca sin ellas y se cae en el primer paso.
# ============================================================================
$ErrorActionPreference = 'Stop'
# En PowerShell 7.4 un comando nativo que sale con codigo distinto de cero
# aborta el script cuando ErrorActionPreference es 'Stop'. Aca los codigos se
# revisan a mano, y uno de ellos es NORMAL: 'git diff --staged --quiet'
# devuelve 1 justamente cuando SI hay cambios que commitear. Sin apagar esto,
# el script se mata solo en el unico caso en que tiene trabajo que hacer.
if (Test-Path variable:PSNativeCommandUseErrorActionPreference) {
  $PSNativeCommandUseErrorActionPreference = $false
}
Set-Location (Split-Path -Parent $PSScriptRoot)

$faltan = @('SAP_LOGIN_URL','SAP_USER','SAP_PASS','SAP_DB','OS_STORAGE_CONN') |
          Where-Object { -not (Get-Item "env:$_" -ErrorAction SilentlyContinue) }
if ($faltan) { Write-Error "Faltan variables de entorno: $($faltan -join ', ')"; exit 1 }

$hoy  = Get-Date -Format 'yyyy-MM-dd'
$mes  = Get-Date -Format 'yyyy-MM'
$dir  = 'data'
$hist = Join-Path $dir 'historico'
New-Item -ItemType Directory -Force -Path $dir, $hist | Out-Null

function Paso([string]$n, [string]$que) { Write-Host "`n[$n] $que" }
# Write-Error con ErrorActionPreference 'Stop' lanza y puede no llegar al
# exit, dejando el codigo de salida a merced del host. El Programador de
# tareas necesita un codigo, no una excepcion bonita.
function Muere([string]$que) { [Console]::Error.WriteLine("ERROR: $que"); exit 1 }

# La lista de meses de un extremo al otro, los dos incluidos: '2026-08' y
# '2026-11' dan '2026-08,2026-09,2026-10,2026-11'. La usan el paso 3 y el 4,
# que piden ventanas distintas sobre la misma idea.
# Cultura INVARIANTE a proposito: ParseExact con la del equipo depende de como
# este configurado, y esto tiene que dar igual en la maquina de cualquiera.
# Si $desde queda adelante de $hasta la lista sale vacia, y de eso se hace
# cargo quien llama.
function ListaDeMeses([string]$desde, [string]$hasta) {
  $inv = [Globalization.CultureInfo]::InvariantCulture
  $out = @()
  $cur = [datetime]::ParseExact("$desde-01", 'yyyy-MM-dd', $inv)
  $fin = [datetime]::ParseExact("$hasta-01", 'yyyy-MM-dd', $inv)
  while ($cur -le $fin) { $out += $cur.ToString('yyyy-MM', $inv); $cur = $cur.AddMonths(1) }
  return ($out -join ',')
}

Write-Host "── cierre diario $hoy ────────────────────────────────"

# 1 · los documentos nuevos. VENTANA DE TRES DIAS, no el mes entero: medido el
#     26-oct, rehacer octubre completo son 15.688 documentos y 58 minutos para
#     traer el movimiento de un dia. Con --desde se piden solo los de la cola y
#     se fusionan con el blob que ya esta.
#     TRES DIAS Y NO UNO porque SAP acepta posteos con fecha vieja: una ventana
#     de un dia se perderia justamente los que llegan tarde.
#     Los dos meses van cuando la ventana cruza el cambio de mes; si no, es el
#     mismo mes dos veces y el script lo resuelve igual. --forzar se queda
#     porque los primeros dias del mes la ventana cubre el mes entero y sin el
#     se saltaria el blob recien creado.
$ventana = (Get-Date).AddDays(-3)
$desde   = $ventana.ToString('yyyy-MM-dd')
$mesIni  = $ventana.ToString('yyyy-MM')
Paso '1/9' "extrayendo desde $desde (meses $mesIni..$mes)"
node backfill/backfill-sap-bin.js $mesIni $mes --desde=$desde --forzar
if ($LASTEXITCODE -ne 0) { Muere "fallo la extraccion desde $desde" }

# 2 · el ancla. Va DESPUES de la extraccion para que la cobertura la alcance.
#     Al reves, el ancla queda adelante de los movimientos y saldo-pool se
#     niega a cuadrar: entre una lectura y otra se mueven pallets.
Paso '2/9' 'leyendo el saldo por bodega'
node backfill/sonda-oinm-bodega.js --salida="$dir/bodegas-hoy.json"
if ($LASTEXITCODE -ne 0) { Muere 'fallo la sonda de bodegas' }

# 3 · el nivel por socio de cada bodega
#     EL MES EN CURSO VA ADENTRO DE LA VENTANA. saldo-pool compara el nivel que
#     calcula contra el saldo vivo de SAP, que es de HOY, y el propio script
#     exige que el ancla caiga dentro de lo que se midio: si la cobertura
#     termina el 31 del mes pasado, los dias del medio no los suma nadie y el
#     resultado sale con la brecha declarada. Esa brecha crecia 24 h por dia
#     desde el 4 de cada mes, que es cuando la ventana de tres dias del paso 1
#     deja de tocar el mes anterior. Medido el 2026-11-05: 36,9 h con tope 24.
#     Enero es el piso porque la semilla es el cierre 2025; un mes sin blob
#     saldo-pool lo tolera y lo declara, asi que la lista puede ir adelantada.
$mesesPool = ListaDeMeses '2026-01' $mes
Paso '3/9' "calculando el nivel por socio (2026-01..$mes)"
node scripts/saldo-pool.js --bodega=RETAIL --meses="$mesesPool" `
  --semilla=backfill/s0-semilla-retail-2025-12-31.json `
  --bodegas="$dir/bodegas-hoy.json" --json="$dir/stock-retail.json"
if ($LASTEXITCODE -ne 0) { Muere 'fallo RETAIL' }

node scripts/saldo-pool.js --bodega=CLIENTES --meses="$mesesPool" `
  --semilla=backfill/s0-semilla-2025-12-31.json `
  --bodegas="$dir/bodegas-hoy.json" --json="$dir/stock-clientes.json"
if ($LASTEXITCODE -ne 0) { Muere 'fallo CLIENTES' }

# 4 · la distribucion diaria de planta. Va DESPUES del ancla (paso 2) a
#     proposito: saldo-planta calcula el nivel hacia atras desde el saldo vivo,
#     asi que si el ancla fuera mas vieja que las lineas toda la serie quedaria
#     corrida. Aca el orden lo garantiza y el aviso de "ancla corrida" no puede
#     aparecer.
#     TODOS LOS MESES QUE TENGAN BLOB, no la ventana de extraccion ni los dos
#     ultimos. $mesIni es la ventana de TRES DIAS del paso 1 y casi siempre
#     vale lo mismo que $mes: usarla aca dejaria la vista con solo el mes en
#     curso, y el dia 1 con un solo dia.
#     POR QUE MIENTRAS MAS LARGA, MEJOR. La apertura del primer dia no se mide:
#     se despeja, y es el residuo donde cae toda diferencia entre el saldo vivo
#     y las lineas. Empujar ese primer dia hacia atras deja mejor calculados
#     los meses de adelante. Medido el 2026-11-05: con la ventana empezando en
#     octubre, RT13-100 SANTIAGO INSPECCION abria en -1.388; agregando agosto y
#     septiembre, en -91, y los negativos de RT13-102 y RT13-103 desaparecieron.
#     $mesDesde SE DECLARA A MANO porque el blob vive en el storage y este
#     script no tiene con que listarlo. Al extraer un mes mas viejo con
#     backfill-sap-bin.js, se corre esta fecha hacia atras y nada mas.
#     EL COSTO: saldo-planta se baja el blob de cada mes, unos 3,9 MB. Con los
#     once meses son ~43 MB por corrida, asi que este paso se demora mas que
#     antes. Es descarga y aritmetica, no peticiones a SAP.
#     NO MATA LA CORRIDA. Si falla, el tablero se arma igual sin esa seccion:
#     armar-tablero-stock trata planta.json como entrada opcional. Una seccion
#     nueva no puede dejar a gerencia sin el tablero.
#     2026-01 desde el 2026-11-06: la tanda de enero a julio entro completa,
#     136.489 documentos sin un solo fallido, asi que lineasbod/ cubre el anio.
$mesDesde = '2026-01'
$mesPrev  = (Get-Date -Day 1).AddDays(-1).ToString('yyyy-MM')

$lista = ListaDeMeses $mesDesde $mes

Paso '4/9' "calculando la distribucion diaria de planta ($mesDesde..$mes)"
node scripts/saldo-planta.js --meses="$lista" --json="$dir/planta.json"
if ($LASTEXITCODE -ne 0) {
  # Falta el blob de algun mes viejo —o $mesDesde quedo adelantado al mes en
  # curso y la lista salio vacia—. Antes de rendirse se prueba la ventana corta
  # de siempre: son dos meses, pero son mejor que ninguno.
  Write-Warning "no se pudo con $lista (falta el blob de algun mes?): se reintenta con $mesPrev,$mes"
  node scripts/saldo-planta.js --meses="$mesPrev,$mes" --json="$dir/planta.json"
}
if ($LASTEXITCODE -ne 0) {
  # Y el mes anterior puede no tener blob todavia: queda el mes en curso solo,
  # que es mejor que quedarse sin la seccion.
  Write-Warning "tampoco con $mesPrev (falta su blob de lineas?): se reintenta solo con $mes"
  node scripts/saldo-planta.js --meses="$mes" --json="$dir/planta.json"
}
if ($LASTEXITCODE -ne 0) {
  Write-Warning 'fallo la distribucion diaria de planta: el tablero se arma sin esa seccion'
  Remove-Item (Join-Path $dir 'planta.json') -ErrorAction SilentlyContinue
}

# 5 · la pagina. Se arma aca y se commitea armada: lo que abre gerencia es un
#     archivo estatico que no depende de nada en tiempo de lectura.
# 5 · el cuadre del pool (los conceptos del informe, y el saldo que los
#     contrasta). Son TRES llamadas porque son tres cosas distintas:
#       · el mes en curso cambia todos los dias y hay que rearmarlo
#       · el ancla y los saldos NO pertenecen a ningun mes: son el punto de
#         partida de todos, y los saldos se copian de saldo-pool, que es su
#         unico dueño. Derivarlos de los flujos daba 216.543 donde el tablero
#         decia 215.148, porque los conceptos del informe no son el
#         movimiento de la bodega
#       · el consolidado se lee de los BLOBS ya escritos, no de lo calculado
#         recien, asi que incluye los meses de corridas anteriores
#     La ventana del consolidado son 12 meses moviles y no el año calendario:
#     en enero un `--desde` anclado al año en curso dejaria la serie con un
#     solo mes.
Paso '5/9' 'armando el cuadre del pool'
$cuadreDesde = (Get-Date).AddMonths(-11).ToString('yyyy-MM')
node backfill/armar-cuadre-rojos.js --mes=$mes --escribir
if ($LASTEXITCODE -ne 0) { Write-Warning 'fallo el armado del cuadre del mes: queda el blob anterior' }
node backfill/armar-cuadre-rojos.js --ancla="$dir/bodegas-hoy.json" --saldos="$dir/stock-clientes.json,$dir/stock-retail.json" --escribir
if ($LASTEXITCODE -ne 0) { Write-Warning 'fallo el ancla o los saldos: Stock Sistema mostrara los saldos en raya' }
node backfill/armar-cuadre-rojos.js --desde=$cuadreDesde --hasta=$mes --consolidar="$dir/cuadre-rojos.json"
if ($LASTEXITCODE -ne 0) { Write-Warning 'fallo el consolidado del cuadre' }

# 5b · la UBICACION DE SISTEMA de retail. Marcelo y M2LINK publican el saldo
#      de RETAIL descontandola; el nuestro no, y esa era toda la diferencia:
#      al 27-12-2026 nosotros deciamos 588.270 y Marcelo 570.018. Restando
#      esto quedan 63 pallets sobre 570 mil.
#
#      NO ES UNA LECTURA DE SAP. El saldo por ubicacion (OIBQ) no es
#      accesible para REDTEC: lo que hay es el MOVIMIENTO en binmov/, que se
#      encadena desde un nivel conocido. La semilla vale 17.890 al 26-10-2026
#      y por eso los meses parten en 2026-10: si la semilla queda fuera de lo
#      leido el script se cae con un mensaje claro en vez de publicar un
#      numero corto. CUANDO 2026-10 SALGA DE LA VENTANA hay que mover la
#      semilla a una fecha mas nueva ya verificada.
Paso '5b/9' 'midiendo la ubicacion de sistema de retail'
$mesesSis = (ListaDeMeses '2026-10' $mes)
node scripts/saldo-sistema-retail.js --bodega=RETAIL --meses="$mesesSis" `
  --semilla=17890 --al=2026-10-26 --json="$dir/sistema-retail.json"
if ($LASTEXITCODE -ne 0) { Write-Warning 'fallo la medicion de la ubicacion de sistema: queda el archivo anterior' }

Paso '6/9' 'armando el tablero'
node scripts/armar-tablero-stock.js `
  --bodegas="$dir/bodegas-hoy.json" `
  --retail="$dir/stock-retail.json" `
  --clientes="$dir/stock-clientes.json" `
  --extra="$dir/tablero-extra.json" `
  --planta="$dir/planta.json" `
  --sistema="$dir/sistema-retail.json" `
  --datos="$dir/datos-stock.json" `
  --salida='stock-flujos-pallets.html'
if ($LASTEXITCODE -ne 0) { Muere 'fallo el armado del tablero' }

# 6 · el cockpit. Lee datos-stock.json, que el paso anterior acaba de escribir:
#     no vuelve a SAP ni recalcula nada, solo cuenta lo mismo de otra forma.
#     Por eso va DESPUES y por eso no puede matar la corrida: si falla, el
#     tablero de detalle ya quedo bien y publicado, que es lo que no se puede
#     perder. El cockpit se queda con el de ayer y se avisa.
Paso '7/9' 'armando el cockpit del pool'
# El desglose por bodega de cada socio es una ENTRADA OPCIONAL: es un corte
# de saldo por ubicacion que entrega TI (ver scripts/importar-oibq.js), no algo
# que esta corrida calcule. Si el archivo no esta, el cockpit sale igual sin ese
# bloque; nunca al reves. Un corte que no llego no puede dejar al area sin cockpit.
$ubic = Join-Path $dir 'ubicaciones-socio.json'
if (Test-Path $ubic) {
  node scripts/armar-cockpit-pool.js `
    --datos="$dir/datos-stock.json" `
    --ubicaciones="$ubic" `
    --salida='cockpit-pool.html'
} else {
  node scripts/armar-cockpit-pool.js `
    --datos="$dir/datos-stock.json" `
    --salida='cockpit-pool.html'
}
if ($LASTEXITCODE -ne 0) { Write-Warning 'fallo el armado del cockpit: queda el de la corrida anterior' }

# 7 · la memoria. Sin esto no hay con que comparar mañana, y la comparacion
#     es lo unico que una lectura en vivo de SAP no puede dar.
Paso '8/9' 'guardando la copia del dia'
# planta.json puede no existir: su paso no mata la corrida, asi que la copia
# tampoco puede. Los otros tres SI tienen que estar — si falta uno, el cierre
# ya habria muerto antes.
foreach ($f in 'bodegas-hoy','stock-retail','stock-clientes','planta') {
  $src = Join-Path $dir "$f.json"
  if (Test-Path $src) { Copy-Item $src (Join-Path $hist "$hoy-$f.json") -Force }
  elseif ($f -ne 'planta') { Muere "falta $src y deberia estar" }
}
# La comparacion no mata la corrida: si no puede leer el historico, el dato
# de hoy YA esta bien calculado y vale la pena publicarlo igual. Pero se avisa,
# porque sin comparacion no hay deteccion de posteos retroactivos.
node scripts/comparar-cierres.js --dir="$hist" --hasta=$hoy
if ($LASTEXITCODE -ne 0) { Write-Warning 'no se pudo comparar con la copia anterior' }
# 60 dias alcanzan para investigar y evitan que el repo se llene: la
# comparacion solo necesita la copia anterior.
# SE CUENTAN DIAS, NO ARCHIVOS. Antes el tope era 180 archivos, que con tres
# familias por dia daban 60 dias; al agregar planta serian 45 sin que nadie lo
# note. Contando por la fecha del nombre, agregar una familia no mueve la
# ventana.
$DIAS_COPIA = 60
$porDia = Get-ChildItem (Join-Path $hist '*.json') |
          Group-Object { $_.Name.Substring(0, 10) } | Sort-Object Name
if ($porDia.Count -gt $DIAS_COPIA) {
  $porDia[0..($porDia.Count - $DIAS_COPIA - 1)] |
    ForEach-Object { $_.Group | Remove-Item -Force }
}

# 8 · empujar. Sin esto el tablero queda en el disco y el sitio sigue
#     mostrando el de ayer. Si el push falla, el dato YA esta calculado: se
#     avisa y se sale con error para que el Programador lo marque, pero no se
#     deshace nada.
Paso '9/9' 'commiteando y empujando'
# Se commitea solo lo que existe: un git add con una ruta inexistente aborta
# todo el add, y planta.json puede faltar legitimamente.
$archivos = @("$dir/stock-retail.json", "$dir/stock-clientes.json", "$dir/bodegas-hoy.json",
              "$dir/planta.json", "$dir/datos-stock.json", "$dir/cuadre-rojos.json",
              "$dir/sistema-retail.json",
              'stock-flujos-pallets.html',
              'cockpit-pool.html', $hist) |
            Where-Object { Test-Path $_ }
git add -- $archivos
if ($LASTEXITCODE -ne 0) { Muere 'fallo git add: se corrio fuera del repositorio?' }
git diff --staged --quiet
if ($LASTEXITCODE -eq 0) {
  Write-Host '  sin cambios: no hay nada que commitear.'
} else {
  git commit -m "Stock y flujos de pallets - cierre $hoy"
  if ($LASTEXITCODE -ne 0) { Muere 'fallo el commit' }
  git push
  if ($LASTEXITCODE -ne 0) { Muere 'el commit quedo local: fallo el push (revisar credenciales de git)' }
  Write-Host '  empujado.'
}

Write-Host "`nlisto. El tablero quedo en stock-flujos-pallets.html y el dato en $dir/datos-stock.json"
