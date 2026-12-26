@echo off
setlocal EnableExtensions DisableDelayedExpansion
title Cockpit-Sicherung einrichten
rem ==========================================================================
rem  Cockpit-Datensicherung einrichten (Windows-Aufgabenplanung)
rem  Doppelklick genuegt. Muss im selben Ordner liegen wie cockpit_sicherung.py.
rem
rem  Legt die Aufgabe "Cockpit Sicherung" fuer den aktuellen Benutzer an:
rem  jeden Sonntag um 13:00 (verpasste Laeufe holt Windows nach dem Start nach),
rem  ohne Fenster (pythonw). Jeder Lauf laedt das private Daten-Repo als ZIP
rem  nach OneDrive\Cockpit-Sicherung (anderer Ordner: Windows-Variable
rem  COCKPIT_SICHERUNG_ZIEL) und meldet den Stand ans Cockpit.
rem  Zweiter Ort, z. B. Festplatte: wird unten abgefragt (COCKPIT_SICHERUNG_ZIEL2).
rem  Token: COCKPIT_POST_TOKEN oder COCKPIT_KLIMA_TOKEN (wie bei Post/Raumklima).
rem
rem  Entfernen:   schtasks /delete /tn "Cockpit Sicherung" /f
rem  Protokoll:   sicherung.log neben dem Skript
rem ==========================================================================
echo.
echo  === Cockpit-Sicherung einrichten ===
echo.
set "PO_BAT=%~f0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$f=[IO.File]::ReadAllText($env:PO_BAT); $ps=($f -split '(?m)^#{2}PS#\s*$',2)[1]; Invoke-Expression $ps"
echo.
pause
exit /b

##PS#
$ErrorActionPreference = 'Stop'
$aufgabe = 'Cockpit Sicherung'
$hier = Split-Path -Parent $env:PO_BAT
$skript = [IO.Path]::Combine($hier, 'cockpit_sicherung.py')
if (-not (Test-Path -LiteralPath $skript)) {
  Write-Host '  FEHLER: cockpit_sicherung.py liegt nicht im selben Ordner wie diese Datei.'
  return
}

# --- Python suchen: zuerst wie beim Hausmeister (Link-Typ cockpit-ablage://), sonst py/python im Pfad ---
$exe = $null; $pyarg = ''
try {
  $cmd = (Get-ItemProperty -LiteralPath 'HKCU:\Software\Classes\cockpit-ablage\shell\open\command').'(default)'
  if ($cmd -match '^\s*"([^"]+)"\s*(-3\b)?') { $exe = $Matches[1]; if ($Matches[2]) { $pyarg = '-3' } }
} catch {}
if (-not $exe) {
  foreach ($n in @('pyw.exe', 'pythonw.exe', 'py.exe', 'python.exe')) {
    $c = Get-Command $n -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c) { $exe = $c.Source; if ($n -like 'py*.exe' -and $n -notlike 'python*') { $pyarg = '-3' }; break }
  }
}
if (-not $exe) {
  Write-Host '  FEHLER: Python nicht gefunden. Bitte Python 3 installieren (python.org) und erneut starten.'
  return
}

# --- Fensterlose Variante (pythonw / pyw) daneben suchen ---------------------
$i = $exe.LastIndexOfAny([char[]]'\/')
$ordner = $exe.Substring(0, [Math]::Max(0, $i))
$name = $exe.Substring($i + 1)
$wname = $null
if ($name -ieq 'py.exe') { $wname = 'pyw.exe' }
elseif ($name -match '^(?i)python(3(\.\d+)?)?\.exe$') { $wname = 'pythonw.exe' }
$pyw = $exe
if ($wname) {
  $kand = $ordner + '\' + $wname
  if (Test-Path -LiteralPath $kand) { $pyw = $kand }
}
Write-Host "  Python:    $pyw $pyarg"

# --- Token pruefen (nur ob vorhanden, der Inhalt wird nicht angezeigt) ------
$tok = $null
foreach ($n in @('COCKPIT_SICHERUNG_TOKEN', 'COCKPIT_POST_TOKEN', 'COCKPIT_KLIMA_TOKEN')) {
  if (-not $tok -and [Environment]::GetEnvironmentVariable($n, 'User')) { $tok = $n }
}
if ($tok) { Write-Host "  Token:     $tok wird benutzt." }
else {
  Write-Host '  FEHLER: Kein Token gesetzt (COCKPIT_POST_TOKEN oder COCKPIT_KLIMA_TOKEN) - siehe Cockpit -> Post -> Einrichtung.'
  return
}

# --- Zweiter Ort (Festplatte) ------------------------------------------------
$z2 = [Environment]::GetEnvironmentVariable('COCKPIT_SICHERUNG_ZIEL2', 'User')
Write-Host ''
Write-Host '  Zusaetzlich zu OneDrive auf eine Festplatte sichern?'
if ($z2) { Write-Host "  Bisher:    $z2 (Enter = so lassen, - = abschalten)" }
else { Write-Host '  Ordner eingeben, z. B. X:\Cockpit-Sicherung (Enter = nur OneDrive)' }
$neu = (Read-Host '  Ordner').Trim().Trim('"')
if ($neu -eq '-') { [Environment]::SetEnvironmentVariable('COCKPIT_SICHERUNG_ZIEL2', $null, 'User'); $z2 = $null }
elseif ($neu) {
  try {
    [IO.Directory]::CreateDirectory($neu) | Out-Null
    [Environment]::SetEnvironmentVariable('COCKPIT_SICHERUNG_ZIEL2', $neu, 'User'); $z2 = $neu
  } catch { Write-Host "  FEHLER: Ordner nicht anlegbar - zweiter Ort bleibt unveraendert." }
}
if ($z2) { Write-Host "  Zweiter Ort: $z2" } else { Write-Host '  Zweiter Ort: keiner' }
Write-Host ''

# --- Aufgabe anlegen: jeden Sonntag 13:00, verpasste Laeufe nach dem Start nachholen ---
$argumente = ("$pyarg `"$skript`" --aufgabe").Trim()
$benutzer = "$env:USERDOMAIN\$env:USERNAME"
function X([string]$s) { [Security.SecurityElement]::Escape($s) }
$tage = (7 - [int](Get-Date).DayOfWeek) % 7
$start = (Get-Date).Date.AddDays($tage).AddHours(13).ToString('yyyy-MM-ddTHH:mm:00')
$xml = @"
<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Cockpit: Daten-Repo woechentlich als ZIP sichern (OneDrive\Cockpit-Sicherung) und den Stand ans Cockpit melden.</Description></RegistrationInfo>
  <Triggers>
    <CalendarTrigger><StartBoundary>$start</StartBoundary><Enabled>true</Enabled><ScheduleByWeek><DaysOfWeek><Sunday /></DaysOfWeek><WeeksInterval>1</WeeksInterval></ScheduleByWeek></CalendarTrigger>
  </Triggers>
  <Principals><Principal id="Author"><UserId>$(X $benutzer)</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>true</RunOnlyIfNetworkAvailable>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <ExecutionTimeLimit>PT30M</ExecutionTimeLimit>
  </Settings>
  <Actions Context="Author"><Exec><Command>$(X $pyw)</Command><Arguments>$(X $argumente)</Arguments><WorkingDirectory>$(X $hier)</WorkingDirectory></Exec></Actions>
</Task>
"@
try {
  Register-ScheduledTask -TaskName $aufgabe -Xml $xml -Force | Out-Null
} catch {
  Write-Host "  FEHLER beim Anlegen der Aufgabe: $($_.Exception.Message)"
  return
}
try {
  $info = Get-ScheduledTaskInfo -TaskName $aufgabe
  if ($info.NextRunTime) { Write-Host ("  Naechster Lauf: " + $info.NextRunTime.ToString('dd.MM. HH:mm')) }
} catch {}
Write-Host "  Aufgabe:   '$aufgabe' - jeden Sonntag 13:00"

# --- Gleich die erste Sicherung anlegen -------------------------------------------
try {
  Start-ScheduledTask -TaskName $aufgabe
  Write-Host '  Erste Sicherung gestartet. In etwa einer Minute steht das Ergebnis in sicherung.log'
  Write-Host '  und die ZIP-Dateien in OneDrive\Cockpit-Sicherung (und am zweiten Ort).'
} catch {
  Write-Host '  Erste Sicherung folgt am Sonntag.'
}
Write-Host ''
Write-Host '  Fertig. Entfernen:  schtasks /delete /tn "Cockpit Sicherung" /f'
