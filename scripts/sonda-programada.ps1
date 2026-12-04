# ============================================================================
#  scripts/sonda-programada.ps1  .  la sonda del portal, para el Programador
#
#  ESTE ARCHIVO EMPIEZA CON BOM UTF-8 Y TIENE QUE SEGUIR ASI, y fuera de los
#  comentarios solo lleva ASCII. Sin BOM, Windows PowerShell 5.1 lee el archivo
#  como CP-1252 y cualquier caracter de caja se vuelve una comilla tipografica
#  que el parser acepta como delimitador de cadena: el guion deja de correr con
#  un error que apunta a una linea que no tiene nada que ver.
#
#  QUE HACE. Envuelve a scripts/sonda-portal.js para una corrida desatendida:
#  comprueba lo que necesita ANTES de arrancar, deja bitacora fechada y sale
#  con un codigo que el Programador sabe leer.
#
#  POR QUE 55 MUESTRAS Y NO 60. La tarea se repite cada hora. Si cada corrida
#  durara los 60 minutos completos, la siguiente llegaria justo encima de la
#  anterior y, con IgnoreNew, se saltaria. Con 55 queda margen.
#
#  LA SONDA NO SE AUTENTICA CONTRA EL PORTAL: no necesita credenciales de
#  Redlink y no abre sesion en Keycloak. Lo unico que pide es OS_STORAGE_CONN,
#  que es donde deja las muestras.
#
#  Uso:
#     powershell -NoProfile -ExecutionPolicy Bypass -File scripts\sonda-programada.ps1
#     powershell -NoProfile -ExecutionPolicy Bypass -File scripts\sonda-programada.ps1 -Muestras 5 -Cada 10
# ============================================================================
param(
  [int]$Muestras = 55,
  [int]$Cada     = 60,
  [string]$Origen = 'redtec-lan'
)
$ErrorActionPreference = 'Stop'

$raiz  = Split-Path -Parent $PSScriptRoot
$guion = Join-Path $PSScriptRoot 'sonda-portal.js'
$bitDir = Join-Path $env:LOCALAPPDATA 'M3DATA\sonda'
$bitacora = Join-Path $bitDir ('sonda-' + (Get-Date -Format 'yyyy-MM-dd') + '.log')

function Registrar([string]$texto) {
  $linea = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $texto
  Write-Host $linea
  Add-Content -LiteralPath $bitacora -Value $linea -Encoding UTF8
}

if (-not (Test-Path -LiteralPath $bitDir)) { New-Item -ItemType Directory -Path $bitDir -Force | Out-Null }

# ---- comprobaciones ANTES de arrancar --------------------------------------
# Una corrida desatendida que falla a los 40 minutos por algo que se sabia al
# segundo cero es una hora de serie perdida sin que nadie se entere.

if (-not (Test-Path -LiteralPath $guion)) {
  Registrar "ERROR: falta $guion"
  exit 2
}

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Registrar 'ERROR: node no esta en el PATH de esta sesion.'
  Registrar '  Si la tarea corre como "solo cuando el usuario inicio sesion", hereda tu PATH.'
  Registrar '  Si no, hay que poner la ruta completa de node.exe en la accion de la tarea.'
  exit 2
}
Registrar ("node       : " + $node.Source)

# OS_STORAGE_CONN: si falta, la sonda NO se cae -- escribe un archivo local y
# sigue. Eso es peor que fallar, porque las muestras no llegan al informe
# combinado y nadie lo nota. Por eso aca se corta.
if (-not $env:OS_STORAGE_CONN) {
  Registrar 'ERROR: falta OS_STORAGE_CONN. Sin esa variable la sonda escribiria un'
  Registrar '  archivo local y las muestras no llegarian al informe combinado.'
  Registrar '  Si la tarea corre sin sesion iniciada, la variable tiene que ser de'
  Registrar '  MAQUINA, no de usuario.'
  exit 2
}
# Largo y nada mas: el valor nunca se escribe en la bitacora.
Registrar ("OS_STORAGE_CONN: presente (largo " + $env:OS_STORAGE_CONN.Length + ")")

# ---- corrida ----------------------------------------------------------------
Registrar ("Sonda: origen '$Origen', $Muestras muestras cada $Cada s")
Push-Location $raiz
try {
  $salida = & node $guion --origen $Origen --repetir $Muestras --cada $Cada 2>&1
  $codigo = $LASTEXITCODE
} finally {
  Pop-Location
}

foreach ($l in $salida) { Add-Content -LiteralPath $bitacora -Value ([string]$l) -Encoding UTF8 }

if ($codigo -ne 0) {
  Registrar "ERROR: la sonda termino con codigo $codigo"
  exit $codigo
}

# Se cuentan las muestras que de verdad salieron, no las que se pidieron.
$hechas = ([string[]]$salida | Where-Object { $_ -match '^\d{4}-\d{2}-\d{2}T' }).Count
Registrar "Listo: $hechas de $Muestras muestras"
if ($hechas -lt $Muestras) {
  Registrar '  OJO: salieron menos de las pedidas. Revisar la bitacora de arriba.'
}
exit 0
