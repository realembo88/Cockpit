@echo off
setlocal EnableExtensions DisableDelayedExpansion
title Cockpit-Raumklima einrichten
rem ==========================================================================
rem  Cockpit-Raumklima einrichten (Windows-Aufgabenplanung)
rem  Doppelklick genuegt. Muss im selben Ordner liegen wie cockpit_klima.py
rem  und hue_config.json (Zugangsschluessel der Hue Bridges).
rem
rem  Legt die Aufgabe "Cockpit Raumklima" fuer den aktuellen Benutzer an:
rem  5 Minuten nach der Anmeldung, danach stuendlich, ohne Fenster (pythonw).
rem  Jeder Lauf liest die Temperaturen der Hue-Bewegungsmelder und schreibt
rem  sie in klima.json im privaten Daten-Repo (Token: COCKPIT_KLIMA_TOKEN).
rem
rem  Entfernen:   schtasks /delete /tn "Cockpit Raumklima" /f
rem  Pausieren:   Aufgabenplanung -> Cockpit Raumklima -> Deaktivieren
rem  Protokoll:   klima.log neben dem Skript
rem ==========================================================================
echo.
echo  === Cockpit-Raumklima einrichten ===
echo.
set "KL_BAT=%~f0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$f=[IO.File]::ReadAllText($env:KL_BAT); $ps=($f -split '(?m)^#{2}PS#\s*$',2)[1]; Invoke-Expression $ps"
echo.
pause
exit /b

##PS#
$ErrorActionPreference = 'Stop'
$aufgabe = 'Cockpit Raumklima'
$hier = Split-Path -Parent $env:KL_BAT
$skript = [IO.Path]::Combine($hier, 'cockpit_klima.py')
if (-not (Test-Path -LiteralPath $skript)) {
  Write-Host '  FEHLER: cockpit_klima.py liegt nicht im selben Ordner wie diese Datei.'
  return
}
if (-not (Test-Path -LiteralPath ([IO.Path]::Combine($hier, 'hue_config.json')))) {
  Write-Host '  WARNUNG: hue_config.json fehlt in diesem Ordner. Datei von deinem Hue-Skript hierher kopieren'
  Write-Host '           oder einmal "python cockpit_klima.py --bridge 192.168.x.x" ausfuehren (Knopf an der Bridge).'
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
$tok = [Environment]::GetEnvironmentVariable('COCKPIT_KLIMA_TOKEN', 'User')
if ($tok) { Write-Host '  Token:     COCKPIT_KLIMA_TOKEN ist gesetzt.' }
else {
  Write-Host '  WARNUNG: COCKPIT_KLIMA_TOKEN ist nicht gesetzt - die Messwerte koennen nicht hochgeladen werden.'
  Write-Host '           Anleitung: Cockpit -> Haus -> Technik -> Raumklima.'
}

# --- Aufgabe anlegen ----------------------------------------------------------
$argumente = ("$pyarg `"$skript`" --aufgabe").Trim()
$akt = New-ScheduledTaskAction -Execute $pyw -Argument $argumente -WorkingDirectory $hier
$benutzer = "$env:USERDOMAIN\$env:USERNAME"
$einst = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
$wer = New-ScheduledTaskPrincipal -UserId $benutzer -LogonType Interactive -RunLevel Limited
$wdh = (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Hours 1) -RepetitionDuration (New-TimeSpan -Days 1)).Repetition
try { $wdh.Duration = $null } catch { $wdh.Duration = 'P3650D' }   # ohne Ende wiederholen
$text = 'Cockpit: Temperaturen der Hue-Bewegungsmelder stuendlich ins Daten-Repo (klima.json).'

$art = ''
try {
  $t = New-ScheduledTaskTrigger -AtLogOn -User $benutzer
  $t.Delay = 'PT5M'
  $t.Repetition = $wdh
  # Zweiter Ausloeser nach Uhrzeit: Der Anmelde-Ausloeser wiederholt erst nach der naechsten Anmeldung.
  $tz = New-ScheduledTaskTrigger -Once -At ((Get-Date).AddMinutes(5)) -RepetitionInterval (New-TimeSpan -Hours 1) -RepetitionDuration (New-TimeSpan -Days 1)
  try { $tz.Repetition.Duration = $null } catch { $tz.Repetition.Duration = 'P3650D' }
  Register-ScheduledTask -TaskName $aufgabe -Action $akt -Trigger @($t, $tz) -Settings $einst -Principal $wer -Description $text -Force | Out-Null
  $art = 'stuendlich ab jetzt und 5 Minuten nach jeder Anmeldung'
} catch {
  try {
    $t = New-ScheduledTaskTrigger -Once -At ((Get-Date).AddMinutes(5)) -RepetitionInterval (New-TimeSpan -Hours 1) -RepetitionDuration (New-TimeSpan -Days 1)
    try { $t.Repetition.Duration = $null } catch { $t.Repetition.Duration = 'P3650D' }
    Register-ScheduledTask -TaskName $aufgabe -Action $akt -Trigger $t -Settings $einst -Principal $wer -Description $text -Force | Out-Null
    $art = 'stuendlich (verpasste Laeufe werden nach dem Start nachgeholt)'
  } catch {
    Write-Host "  FEHLER beim Anlegen der Aufgabe: $($_.Exception.Message)"
    return
  }
}
Write-Host "  Aufgabe:   '$aufgabe' - $art"

# --- Einmal sofort starten ------------------------------------------------------
try {
  Start-ScheduledTask -TaskName $aufgabe
  Write-Host '  Erster Lauf gestartet. In etwa einer Minute steht das Ergebnis in klima.log und im Cockpit.'
} catch {
  Write-Host '  Erster Lauf folgt beim naechsten Ausloeser.'
}
Write-Host ''
Write-Host '  Fertig. Entfernen:  schtasks /delete /tn "Cockpit Raumklima" /f'
