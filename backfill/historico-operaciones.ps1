# ============================================================================
#  backfill/historico-operaciones.ps1  ·  Reproceso de TODA la historia del cold
#
#  ESTE ARCHIVO EMPIEZA CON BOM UTF-8 Y TIENE QUE SEGUIR ASI, y las lineas de
#  CODIGO van en ASCII puro. Sin BOM, powershell.exe 5.1 lo lee como CP-1252 y
#  cada raya de una linea decorativa inyecta media comilla tipografica, que el
#  parser toma como delimitador de cadena y rompe el archivo en lugares que no
#  tienen nada que ver. Mismo criterio que reparar-dias-cold.ps1.
#
#  QUE RESUELVE. El cold store solo se reescribe en una ventana movil de 45
#  dias: todo lo anterior quedo congelado con el estado que tenia cuando se
#  escribio por ultima vez. Por eso una transferencia de hace meses puede verse
#  en el m3link con un estado que en Redlink ya cambio. Reprocesar la historia
#  completa lo alinea de una vez, y como esas operaciones ya estan cerradas, no
#  se vuelve a desalinear.
#
#  POR QUE EN TRAMOS Y NO DE UNA. backfill-operaciones.js acumula TODO en
#  memoria y recien al final escribe. Tres anos de una sola corrida son del
#  orden de 5 GB de heap y, peor, un solo tramo que falle bota la corrida
#  entera: lo acumulado se pierde y hay que empezar de cero. Un proceso de node
#  por trimestre deja la memoria en cientos de MB y acota cualquier falla a su
#  propio trimestre.
#
#  POR QUE --fusionar, Y ESTO ES LO IMPORTANTE. guardarDia sobrescribe el blob
#  del dia ENTERO. Si Redlink hoy devuelve menos filas que las que el dia ya
#  tiene, la corrida lo deja peor que antes y no hay vuelta atras. No es
#  teorico: scripts/dias-sin-reconstruir.json documenta el 2024-02-13, donde un
#  retiro de 640 pallets de Walmart ya no esta en el origen (se volvio a pedir
#  con 60 y con 365 dias de margen y las dos corridas devolvieron exactamente
#  lo mismo). Con --fusionar, la operacion que Redlink ya no trae se CONSERVA,
#  la que reubico en otro dia se suelta de este (no se duplica) y la que sigue
#  en este dia refresca su estado. Por eso esta corrida no necesita respaldo
#  previo de 1.000 dias para ser segura.
#
#  LAS CREDENCIALES NO VAN ACA. Se leen del entorno y si falta alguna el script
#  para y dice CUAL, nunca su valor.
#    $env:OS_STORAGE_CONN        = '<cadena del storage redtecos>'
#    $env:REDLINK_USER           = '<usuario del portal>'
#    $env:REDLINK_PASS           = '<clave>'
#    $env:REDLINK_CLIENT_SECRET  = '<secret del cliente apiportalredtec>'
#  En PowerShell la clave va entre comillas SIMPLES: con dobles, un '$' adentro
#  se expande como variable y la clave llega cortada sin que nada avise.
#
#  SE PUEDE CORTAR Y RETOMAR. Cada trimestre que termina bien queda anotado en
#  backfill/estado-historico-operaciones.json, y una corrida nueva los salta.
#  Para empezar de cero, borrar ese archivo.
#
#  USO:
#    .\backfill\historico-operaciones.ps1 -SoloMostrar        # el plan, sin tocar nada
#    .\backfill\historico-operaciones.ps1                     # 2024-01-01 -> ayer
#    .\backfill\historico-operaciones.ps1 -Desde 2024-01-01 -Hasta 2024-12-31
#    .\backfill\historico-operaciones.ps1 -MesesPorTramo 1    # tramos mas chicos
#    .\backfill\historico-operaciones.ps1 -TramoDias 7        # Redlink lento
# ============================================================================
[CmdletBinding()]
param(
  [string]$Desde = '2024-01-01',
  [string]$Hasta = '',
  [int]$MesesPorTramo = 3,
  [int]$TramoDias = 10,
  [int]$MargenDias = 60,
  [int]$MemoriaMB = 3072,
  [int]$FallasSeguidasTope = 2,
  [switch]$SinFusion,
  [switch]$SoloMostrar
)

$ErrorActionPreference = 'Stop'
# Los codigos de salida de node se revisan a mano mas abajo: sin apagar esto,
# el primer tramo que falle mata el script en vez de dejarlo seguir con el
# siguiente y reportar al final.
if (Test-Path variable:PSNativeCommandUseErrorActionPreference) {
  $PSNativeCommandUseErrorActionPreference = $false
}
Set-Location (Split-Path -Parent $PSScriptRoot)

function Muere([string]$que) { [Console]::Error.WriteLine("ERROR: $que"); exit 1 }

# -- comprobaciones antes de tocar nada --------------------------------------
if ($Hasta -eq '') { $Hasta = (Get-Date).AddDays(-1).ToString('yyyy-MM-dd') }
foreach ($f in @(@{n='Desde';v=$Desde}, @{n='Hasta';v=$Hasta})) {
  if ($f.v -notmatch '^\d{4}-\d{2}-\d{2}$') { Muere "$($f.n) invalido: $($f.v) (formato AAAA-MM-DD)" }
}
if ($Desde -gt $Hasta) { Muere "el rango esta al reves: $Desde es posterior a $Hasta" }
if ($MesesPorTramo -lt 1) { Muere 'MesesPorTramo tiene que ser 1 o mas' }
if ($TramoDias -lt 1)     { Muere 'TramoDias tiene que ser 1 o mas' }

if (-not (Test-Path 'backfill/backfill-operaciones.js')) {
  Muere 'no encuentro backfill/backfill-operaciones.js (se corrio fuera del repositorio?)'
}

$faltan = @('OS_STORAGE_CONN','REDLINK_USER','REDLINK_PASS','REDLINK_CLIENT_SECRET') |
          Where-Object { -not (Get-Item "env:$_" -ErrorAction SilentlyContinue) }
if ($faltan -and -not $SoloMostrar) { Muere "faltan variables de entorno: $($faltan -join ', ')" }

# Diagnostico ENMASCARADO: solo el largo, ningun valor ni parcial. Sirve para
# el error mas comun, que es cargarlas con comillas dobles.
if (-not $faltan) {
  Write-Host "`ncredenciales cargadas (sin mostrar valores):"
  foreach ($n in @('REDLINK_USER','REDLINK_PASS','REDLINK_CLIENT_SECRET')) {
    $v = (Get-Item "env:$n").Value
    $bordes = if ($v -ne $v.Trim()) { '  OJO: tiene espacios en los bordes' } else { '' }
    Write-Host ("  {0,-22} {1,3} caracteres{2}" -f $n, $v.Length, $bordes)
  }
}

# OPS_ORIGEN explicito: con 'rdt' (el valor por omision en otras rutas) se le
# piden las filas al proveedor que se dio de baja. backfill-operaciones.js usa
# redlink-fetch directo, pero se deja puesto para que el entorno sea el mismo
# que el del workflow y no dependa de un default.
if (-not $env:OPS_ORIGEN) { $env:OPS_ORIGEN = 'redlink' }
$env:OS_BACKFILL_TRAMO_DIAS  = "$TramoDias"
$env:OS_BACKFILL_MARGEN_DIAS = "$MargenDias"

# -- el plan ------------------------------------------------------------------
# Un tramo por bloque de meses. El ultimo se recorta al Hasta pedido.
$tramos = @()
$ini = [datetime]::ParseExact($Desde, 'yyyy-MM-dd', $null)
$fin = [datetime]::ParseExact($Hasta, 'yyyy-MM-dd', $null)
while ($ini -le $fin) {
  $corte = $ini.AddMonths($MesesPorTramo).AddDays(-1)
  if ($corte -gt $fin) { $corte = $fin }
  $tramos += @{ desde = $ini.ToString('yyyy-MM-dd'); hasta = $corte.ToString('yyyy-MM-dd') }
  $ini = $corte.AddDays(1)
}

$estadoRuta = 'backfill/estado-historico-operaciones.json'
$hechos = @{}
if (Test-Path $estadoRuta) {
  try {
    $j = Get-Content $estadoRuta -Raw | ConvertFrom-Json
    foreach ($k in $j.hechos) { $hechos[$k] = $true }
  } catch { Write-Host "  (no se pudo leer $estadoRuta, se empieza de cero)" }
}

$pendientes = $tramos | Where-Object { -not $hechos["$($_.desde)..$($_.hasta)"] }
$dias = ([datetime]::ParseExact($Hasta,'yyyy-MM-dd',$null) - [datetime]::ParseExact($Desde,'yyyy-MM-dd',$null)).Days + 1

Write-Host "`n-- reproceso historico de operaciones ----------------"
Write-Host "  rango        : $Desde -> $Hasta  ($dias dias)"
Write-Host "  tramos       : $($tramos.Count) de $MesesPorTramo mes(es)  |  $($pendientes.Count) por correr"
Write-Host "  consulta     : tramos de $TramoDias dias, margen de entrada $MargenDias dias"
Write-Host "  escritura    : $(if ($SinFusion) { 'SOBRESCRIBE el dia (destructivo)' } else { 'fusion: no pierde lo que el origen ya no trae' })"
Write-Host "  memoria node : $MemoriaMB MB por tramo"
if ($SinFusion) {
  Write-Host "`n  OJO: sin fusion, un dia que Redlink devuelva corto queda corto para"
  Write-Host "  siempre. Para rango historico eso es justo lo que hay que evitar."
}
foreach ($t in $tramos) {
  $marca = if ($hechos["$($t.desde)..$($t.hasta)"]) { 'ya hecho' } else { 'pendiente' }
  Write-Host ("    {0} .. {1}   {2}" -f $t.desde, $t.hasta, $marca)
}

if ($SoloMostrar) { Write-Host "`n(-SoloMostrar: no se corrio nada)"; exit 0 }
if ($pendientes.Count -eq 0) { Write-Host "`nNo queda nada por correr. Borra $estadoRuta para empezar de cero."; exit 0 }

$sello = (Get-Date).ToString('yyyyMMdd-HHmmss')
$log = "backfill/log-historico-$sello.txt"
Write-Host "`n  bitacora     : $log`n"

# -- la corrida ---------------------------------------------------------------
# OJO AL TIPO, y costo una corrida de humo descubrirlo: asignar el resultado de
# un `if` DESENVUELVE el arreglo de un solo elemento y deja un string. Despues
# `@$argsFusion` lo despliega LETRA POR LETRA ('- - f u s i o n a r'), node no ve
# ninguna bandera y la corrida historica sale en modo SOBRESCRIBIR. Con el tipo
# puesto, el arreglo sigue siendo arreglo.
[string[]]$argsFusion = @()
if (-not $SinFusion) { $argsFusion = @('--fusionar') }
$okN = 0; $malN = 0; $seguidas = 0; $fallados = @()
$t0 = Get-Date

foreach ($t in $pendientes) {
  $clave = "$($t.desde)..$($t.hasta)"
  $tIni = Get-Date
  Write-Host "[$($okN + $malN + 1)/$($pendientes.Count)] $clave"
  & node "--max-old-space-size=$MemoriaMB" 'backfill/backfill-operaciones.js' $t.desde $t.hasta @argsFusion 2>&1 |
    Tee-Object -FilePath $log -Append | ForEach-Object { Write-Host "    $_" }
  $codigo = $LASTEXITCODE
  $mins = [math]::Round(((Get-Date) - $tIni).TotalMinutes, 1)

  if ($codigo -eq 0) {
    $okN++; $seguidas = 0
    $hechos[$clave] = $true
    # Se anota DESPUES de cada tramo y no al final: si la corrida se corta, lo
    # hecho queda hecho y la proxima lo salta.
    @{ hechos = @($hechos.Keys); actualizado = (Get-Date).ToString('o') } |
      ConvertTo-Json -Depth 3 | Set-Content $estadoRuta -Encoding UTF8
    Write-Host "    OK en $mins min`n"
  } else {
    $malN++; $seguidas++; $fallados += $clave
    Write-Host "    FALLO (codigo $codigo) despues de $mins min`n"
    if ($seguidas -ge $FallasSeguidasTope) {
      Write-Host "  $seguidas fallas seguidas: se corta aca para no quemar la noche contra"
      Write-Host "  un Redlink que no esta respondiendo. Lo hecho quedo anotado: volver a"
      Write-Host "  correr el script retoma donde quedo."
      break
    }
  }
}

$total = [math]::Round(((Get-Date) - $t0).TotalMinutes, 1)
Write-Host "-- fin ------------------------------------------------"
Write-Host "  tramos OK    : $okN"
Write-Host "  tramos con falla: $malN"
if ($fallados) { Write-Host "    $($fallados -join '  ')" }
Write-Host "  tiempo       : $total min"
Write-Host "  bitacora     : $log"
if ($malN -gt 0) {
  Write-Host "`n  Para reintentar solo lo que fallo, volver a correr el mismo comando:"
  Write-Host "  los tramos que terminaron bien estan anotados y se saltan solos."
  exit 3
}
Write-Host "`n  Listo. Despues de esto conviene revisar un dia viejo en el m3link y"
Write-Host "  comparar su etapa contra el portal."
exit 0
