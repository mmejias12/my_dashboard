# ============================================================================
#  scripts/programar-sonda.ps1  .  deja la sonda del portal corriendo sola
#
#  ESTE ARCHIVO EMPIEZA CON BOM UTF-8 Y TIENE QUE SEGUIR ASI (misma razon que
#  programar-cierre.ps1: sin BOM, PowerShell 5.1 lo lee como CP-1252).
#
#  QUE HACE. Registra "M3DATA - sonda del portal" en el Programador de tareas:
#  arranca ahora y se repite CADA HORA, indefinidamente, corriendo
#  scripts\sonda-programada.ps1 parado en la raiz del repositorio.
#
#  POR QUE CADA HORA Y NO UNA SOLA VEZ PARA SIEMPRE. Cada corrida toma 55
#  muestras, una por minuto, y termina. Si un proceso se cuelga o la maquina se
#  reinicia, la hora siguiente lo levanta solo: la serie se repara sin que nadie
#  mire. Un proceso unico de dias enteros no tiene esa propiedad.
#
#  POR QUE "SOLO CUANDO EL USUARIO INICIO SESION". La tarea hereda el entorno
#  del usuario, que es donde esta OS_STORAGE_CONN -- lo mismo que hace el cierre
#  diario. Si se quiere que corra sin sesion iniciada, la variable tiene que ser
#  de MAQUINA y hay que cambiar -LogonType a S4U.
#
#  NO PIDE PERMISOS DE ADMINISTRADOR: registra la tarea para el usuario actual.
#
#  Uso:
#     powershell -NoProfile -ExecutionPolicy Bypass -File scripts\programar-sonda.ps1
#     powershell -NoProfile -ExecutionPolicy Bypass -File scripts\programar-sonda.ps1 -Origen redtec-planta
#     powershell -NoProfile -ExecutionPolicy Bypass -File scripts\programar-sonda.ps1 -Quitar
#
#  Volver a correrlo no duplica la tarea: la reemplaza.
# ============================================================================
param(
  [string]$Origen = 'redtec-lan',
  [int]$Muestras  = 55,
  [switch]$Quitar
)
$ErrorActionPreference = 'Stop'

$nombre = 'M3DATA - sonda del portal'
$ruta   = '\M3DATA\'

if (-not (Get-Command Register-ScheduledTask -ErrorAction SilentlyContinue)) {
  [Console]::Error.WriteLine('ERROR: este Windows no trae el modulo ScheduledTasks.')
  exit 2
}

function Existe {
  Get-ScheduledTask -TaskName $nombre -TaskPath $ruta -ErrorAction SilentlyContinue
}

if ($Quitar) {
  if (Existe) {
    Unregister-ScheduledTask -TaskName $nombre -TaskPath $ruta -Confirm:$false
    Write-Host "Tarea '$nombre' eliminada. La serie deja de alimentarse."
  } else {
    Write-Host "No habia ninguna tarea '$nombre' que eliminar."
  }
  exit 0
}

$guion = Join-Path $PSScriptRoot 'sonda-programada.ps1'
$raiz  = Split-Path -Parent $PSScriptRoot
foreach ($f in @($guion, (Join-Path $PSScriptRoot 'sonda-portal.js'))) {
  if (-not (Test-Path -LiteralPath $f)) {
    [Console]::Error.WriteLine("ERROR: falta $f")
    exit 2
  }
}

# Se avisa ACA, no cuando falle la primera corrida de madrugada.
if (-not $env:OS_STORAGE_CONN) {
  Write-Host ''
  Write-Host 'AVISO: OS_STORAGE_CONN no esta en esta sesion. La tarea se registra igual,'
  Write-Host '  pero cada corrida va a salir con error hasta que la variable exista para'
  Write-Host '  el usuario que la ejecuta.'
  Write-Host ''
}

$accion = New-ScheduledTaskAction -Execute 'powershell.exe' `
            -Argument ('-NoProfile -ExecutionPolicy Bypass -File "' + $guion + '" -Origen ' + $Origen + ' -Muestras ' + $Muestras) `
            -WorkingDirectory $raiz

# Arranca en el proximo minuto y se repite cada hora sin fecha de termino.
# TimeSpan::MaxValue es la forma que entiende el Programador para "indefinido".
$disparo = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) `
             -RepetitionInterval (New-TimeSpan -Hours 1) `
             -RepetitionDuration ([TimeSpan]::MaxValue)

$yo = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$quien = New-ScheduledTaskPrincipal -UserId $yo -LogonType Interactive -RunLevel Limited

#  IgnoreNew: si una corrida se alargo, la siguiente no arranca encima.
#  Tope de 58 minutos: una corrida de 55 muestras dura ~55; a los 58 esta
#    colgada y conviene matarla para que la hora siguiente empiece limpia.
#  DontStopOnIdleEnd y las de bateria: que no la corte si nadie toca el teclado
#    ni cuando el equipo pasa a bateria. La serie tiene que ser continua o no
#    sirve para comparar horas.
$opciones = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew `
              -ExecutionTimeLimit (New-TimeSpan -Minutes 58) `
              -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -DontStopOnIdleEnd `
              -StartWhenAvailable

Register-ScheduledTask -TaskName $nombre -TaskPath $ruta -Action $accion `
  -Trigger $disparo -Principal $quien -Settings $opciones -Force `
  -Description 'Mide la latencia del portal Redlink desde la red de REDTEC, sin autenticarse. Lo arma scripts/programar-sonda.ps1.' |
  Out-Null

# SE LEE DE VUELTA lo que quedo registrado, no lo que se pidio.
$tarea = Existe
if (-not $tarea) {
  [Console]::Error.WriteLine('ERROR: la tarea no quedo registrada.')
  exit 1
}
$info = Get-ScheduledTaskInfo -TaskName $nombre -TaskPath $ruta

Write-Host ''
Write-Host "Tarea registrada: $ruta$nombre"
Write-Host "  programa    : $($tarea.Actions[0].Execute)"
Write-Host "  argumentos  : $($tarea.Actions[0].Arguments)"
Write-Host "  iniciar en  : $($tarea.Actions[0].WorkingDirectory)"
Write-Host "  usuario     : $($tarea.Principal.UserId)  ($($tarea.Principal.LogonType))"
Write-Host "  arranca     : $($tarea.Triggers[0].StartBoundary)"
Write-Host "  repite cada : $($tarea.Triggers[0].Repetition.Interval)"
Write-Host "  estado      : $($tarea.State)"
Write-Host "  proxima vez : $($info.NextRunTime)"
Write-Host ''
Write-Host "Para probarla ahora mismo:  Start-ScheduledTask -TaskName '$nombre' -TaskPath '$ruta'"
Write-Host "Para sacarla:               programar-sonda.ps1 -Quitar"
Write-Host "Bitacora de cada corrida:   $env:LOCALAPPDATA\M3DATA\sonda"
Write-Host "Para ver la serie:          node scripts\sonda-portal.js --informe"
