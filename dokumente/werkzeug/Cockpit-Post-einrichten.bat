@echo off
setlocal EnableExtensions DisableDelayedExpansion
title Cockpit-Post einrichten
rem ==========================================================================
rem  Cockpit-Post einrichten (Windows-Aufgabenplanung)
rem  Doppelklick genuegt. Muss im selben Ordner liegen wie cockpit_post.py.
rem  Vorher einmal:  python cockpit_post.py --einrichten
rem  (Postfaecher und Passwoerter, Passwoerter landen in der
rem   Windows-Anmeldeinformationsverwaltung).
rem
rem  Legt die Aufgabe "Cockpit Post" fuer den aktuellen Benutzer an:
rem  alle 5 Minuten (und 2 Minuten nach der Anmeldung), ohne Fenster (pythonw).
rem  Jeder Lauf fuehrt die Auftraege aus dem Cockpit aus, wendet die Regeln an
rem  und schreibt Absender und Betreff der ungelesenen Mails in post.json im
rem  privaten Daten-Repo (Token: COCKPIT_POST_TOKEN oder COCKPIT_KLIMA_TOKEN).
rem
rem  Entfernen:   schtasks /delete /tn "Cockpit Post" /f
rem  Pausieren:   Aufgabenplanung -> Cockpit Post -> Deaktivieren
rem  Protokoll:   post.log und post_aktionen.log neben dem Skript
rem ==========================================================================
echo.
echo  === Cockpit-Post einrichten ===
echo.
set "PO_BAT=%~f0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$f=[IO.File]::ReadAllText($env:PO_BAT); $ps=($f -split '(?m)^#{2}PS#\s*$',2)[1]; Invoke-Expression $ps"
echo.
pause
exit /b

##PS#
$ErrorActionPreference = 'Stop'
$aufgabe = 'Cockpit Post'
$hier = Split-Path -Parent $env:PO_BAT
$skript = [IO.Path]::Combine($hier, 'cockpit_post.py')
if (-not (Test-Path -LiteralPath $skript)) {
  Write-Host '  FEHLER: cockpit_post.py liegt nicht im selben Ordner wie diese Datei.'
  return
}
if (-not (Test-Path -LiteralPath ([IO.Path]::Combine($hier, 'post_konten.json')))) {
  Write-Host '  FEHLER: Noch keine Postfaecher eingerichtet. Zuerst in diesem Ordner ausfuehren:'
  Write-Host '          python cockpit_post.py --einrichten'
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
$tok = [Environment]::GetEnvironmentVariable('COCKPIT_POST_TOKEN', 'User')
$tok2 = [Environment]::GetEnvironmentVariable('COCKPIT_KLIMA_TOKEN', 'User')
if ($tok) { Write-Host '  Token:     COCKPIT_POST_TOKEN ist gesetzt.' }
elseif ($tok2) { Write-Host '  Token:     COCKPIT_KLIMA_TOKEN wird mitbenutzt (Daten-Repo).' }
else {
  Write-Host '  WARNUNG: Weder COCKPIT_POST_TOKEN noch COCKPIT_KLIMA_TOKEN ist gesetzt -'
  Write-Host '           die Liste kann nicht ins Cockpit hochgeladen werden. Anleitung: Cockpit -> Post -> Einrichtung.'
}

# --- Aufgabe anlegen ----------------------------------------------------------
# Als Aufgaben-XML: Ausloeser nach Uhrzeit, alle 5 Minuten ohne Ende (keine Wiederholungsdauer),
# dazu ein Lauf 2 Minuten nach jeder Anmeldung. Laeuft nur, solange du angemeldet bist (kein Kennwort noetig) -
# die Postfach-Passwoerter liegen in deiner Anmeldeinformationsverwaltung und sind nur dann lesbar.
$argumente = ("$pyarg `"$skript`" --aufgabe").Trim()
$benutzer = "$env:USERDOMAIN\$env:USERNAME"
function X([string]$s) { [Security.SecurityElement]::Escape($s) }
$start = (Get-Date).AddMinutes(1).ToString('yyyy-MM-ddTHH:mm:00')
function AufgabeXml([bool]$mitAnmeldung) {
  $anm = ''
  if ($mitAnmeldung) { $anm = "<LogonTrigger><Enabled>true</Enabled><UserId>$(X $benutzer)</UserId><Delay>PT2M</Delay></LogonTrigger>" }
@"
<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Cockpit: Postfaecher alle 5 Minuten abgleichen - Auftraege aus dem Cockpit, Regeln, Liste der ungelesenen Mails (post.json).</Description></RegistrationInfo>
  <Triggers>
    <TimeTrigger><Repetition><Interval>PT5M</Interval><StopAtDurationEnd>false</StopAtDurationEnd></Repetition><StartBoundary>$start</StartBoundary><Enabled>true</Enabled></TimeTrigger>
    $anm
  </Triggers>
  <Principals><Principal id="Author"><UserId>$(X $benutzer)</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <ExecutionTimeLimit>PT10M</ExecutionTimeLimit>
  </Settings>
  <Actions Context="Author"><Exec><Command>$(X $pyw)</Command><Arguments>$(X $argumente)</Arguments><WorkingDirectory>$(X $hier)</WorkingDirectory></Exec></Actions>
</Task>
"@
}
$art = ''
try {
  Register-ScheduledTask -TaskName $aufgabe -Xml (AufgabeXml $true) -Force | Out-Null
  $art = 'alle 5 Minuten und 2 Minuten nach jeder Anmeldung'
} catch {
  # Manche Windows-Versionen erlauben Anmelde-Ausloeser nur mit Administratorrechten.
  try {
    Register-ScheduledTask -TaskName $aufgabe -Xml (AufgabeXml $false) -Force | Out-Null
    $art = 'alle 5 Minuten (verpasste Laeufe holt Windows nach dem Start nach)'
  } catch {
    Write-Host "  FEHLER beim Anlegen der Aufgabe: $($_.Exception.Message)"
    return
  }
}
try {
  $info = Get-ScheduledTaskInfo -TaskName $aufgabe
  if ($info.NextRunTime) { Write-Host ("  Naechster Lauf: " + $info.NextRunTime.ToString('dd.MM. HH:mm')) }
} catch {}
Write-Host "  Aufgabe:   '$aufgabe' - $art"

# --- Einmal sofort starten ------------------------------------------------------
try {
  Start-ScheduledTask -TaskName $aufgabe
  Write-Host '  Erster Lauf gestartet. In etwa einer Minute steht das Ergebnis in post.log und im Cockpit unter Post.'
} catch {
  Write-Host '  Erster Lauf folgt beim naechsten Ausloeser.'
}
Write-Host ''
Write-Host '  Fertig. Entfernen:  schtasks /delete /tn "Cockpit Post" /f'
