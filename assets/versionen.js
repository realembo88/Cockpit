/* Versionsverlauf des Cockpits: neueste zuerst. Anzeige unter Einstellungen → „Was ist neu“.
   Große Umbauten: neue Hauptnummer (4.0), neue Funktionen: 3.2, 3.3 … Kleine Korrekturen laufen ohne eigene Nummer mit.
   Zu jeder Version gehört auf GitHub die Markierung v<Nummer>. Der Verlauf ist öffentlich: nichts Privates hineinschreiben.
   pi: So neu müssen die Dienste auf dem Raspberry Pi mindestens sein. tun: was von Hand zu erledigen ist. */
window.VERSIONEN=[
  {v:"3.4",d:"2026-12-27",t:"Aufgabenliste aufgeräumt",neu:[
    "Startseite: Zählerablesungen zum Jahresende stehen nur noch im Jahreswechsel, sonst zusammengefasst in einer Zeile",
    "Eingetragene Zählerstände und Heizungsdruck haken ihre Frist selbst ab",
    "Jede Aufgabe führt direkt an die Stelle, an der sie erledigt wird"]},
  {v:"3.3",d:"2026-12-27",t:"Eigener Mindestpreis für Freitag und Samstag",pi:"3.3",tun:"Raspberry Pi: Einrichtungsbefehl einmal ausführen",neu:[
    "Ferienwohnung: Mindestpreis getrennt für Sonntag bis Donnerstag und für Freitag und Samstag"]},
  {v:"3.2",d:"2026-12-27",t:"Fahrzeuge als verkauft markieren",neu:[
    "Auto: Ein verkauftes Fahrzeug verschwindet aus der Auswahl und erinnert nicht mehr, seine Daten bleiben erhalten"]},
  {v:"3.1",d:"2026-12-26",t:"Preise automatisch nach Smoobu",pi:"3.1",tun:"Raspberry Pi: Einrichtungsbefehl einmal ausführen",neu:[
    "Ferienwohnung: Der Raspberry Pi kann Preise nach deinen Regeln in Smoobu setzen, mit Test, Protokoll, Ausschalter und Rückweg zum Grundpreis",
    "Einstellungen: Versionsnummer und „Was ist neu“"]},
  {v:"3.0",d:"2026-12-26",t:"Erste nummerierte Version",neu:[
    "Raspberry Pi liefert Energie, Raumklima, Post und Smoobu",
    "Energie: Live-Werte, Ladevorgänge und Hochrechnung der Monatskosten",
    "Jahreswechsel: Checkliste zum 31.12.",
    "Datensicherung jeden Sonntag an zwei Orte, mit Programm",
    "Ferienwohnung: Preisvorschläge und gesperrte Zeiträume",
    "Finanzen: Vermögen mit Kontoständen, ETFs, Bitcoin, Aktien und Edelmetallen"]}
];
