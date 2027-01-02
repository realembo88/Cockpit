/* Versionsverlauf des Cockpits: neueste zuerst. Anzeige unter Einstellungen → „Was ist neu“.
   Große Umbauten: neue Hauptnummer (4.0), neue Funktionen: 3.2, 3.3 … Kleine Korrekturen laufen ohne eigene Nummer mit.
   Zu jeder Version gehört auf GitHub die Markierung v<Nummer>. Der Verlauf ist öffentlich: nichts Privates hineinschreiben.
   pi: So neu müssen die Dienste auf dem Raspberry Pi mindestens sein.
   energie: dasselbe für den Dienst „cockpit-energie“. tun: was von Hand zu erledigen ist. */
window.VERSIONEN=[
  {v:"3.13",d:"2027-01-02",t:"CO₂-Kosten in der Nebenkostenabrechnung",neu:[
    "Haus › Abrechnung › Kosten: CO₂-Menge und CO₂-Kosten der Gasrechnung eintragen, das Cockpit bestimmt die Stufe und zieht den Anteil des Vermieters bei den Mietern ab",
    "Der Brief weist Ausstoß, Einstufung und Aufteilung in der Anlage aus und nennt den Zeitraum der Gasrechnung",
    "Hinweis, solange die Angaben für das Jahr fehlen"]},
  {v:"3.12",d:"2026-12-31",t:"Kredite und Reinvermögen",neu:[
    "Finanzen › Vermögen: Kredite mit Restschuld, Zinssatz, Zins und Tilgung im Jahr und Kurve bis zum Ende. Die Restschuld läuft mit jeder gebuchten Rate weiter",
    "Die Finanzübersicht der Bank (CSV) legt Kredite an oder aktualisiert sie. Kundennummer, IBAN und Namen werden nicht übernommen",
    "Immobilien als Schätzwert und das Reinvermögen nach Abzug der Kredite",
    "Startseite: Hinweis ab zwei Jahren vor dem Ende der Zinsbindung"]},
  {v:"3.11",d:"2026-12-30",t:"Nicht erfasste Ladungen zählen zur Wallbox",energie:"3.11",tun:"Raspberry Pi: Einrichtungsbefehl für Energie einmal ausführen",neu:[
    "Hat evcc eine Ladung verpasst, bucht der Pi sie danach vom Hausverbrauch auf die Wallbox um, in Tageswerten und Diagramm"]},
  {v:"3.10",d:"2026-12-30",t:"Wache für die Wallbox",energie:"3.10",tun:"Raspberry Pi: Einrichtungsbefehl für Energie einmal ausführen",neu:[
    "Startseite und Energie › Live warnen, wenn evcc die Wallbox nicht mehr lesen kann oder sie nicht erreichbar ist",
    "Der Pi startet evcc dann nach etwa zehn Minuten selbst neu, nie während einer Ladung, höchstens einmal je Stunde",
    "Nicht erfasste Energie wird direkt an der Wallbox abgelesen und zum Nachtragen angezeigt"]},
  {v:"3.9",d:"2026-12-29",t:"Mobilität nach Fahrzeug",neu:[
    "Finanzen: „Mobilität“ lässt sich in Übersicht und Monaten nach Fahrzeug aufklappen, der Kauf steht getrennt",
    "Buchungen: Fahrzeug und Kostenart antippen und ändern, Werkstätten lassen sich merken. Kennzeichen, Versicherungsnummern und Tankeinträge werden von selbst erkannt",
    "Auto: neuer Reiter „Kosten“ mit Sprit, Werkstatt, Versicherung, Steuer und Kauf je Fahrzeug, Ladestrom nur zur Anzeige"]},
  {v:"3.8",d:"2026-12-28",t:"Aufgeräumt: weniger Kacheln, weniger Reiter",pi:"3.8",tun:"Raspberry Pi: Einrichtungsbefehl einmal ausführen (für den ruhigeren Post-Abruf)",neu:[
    "Verträge: Fixkosten, Abo-Check und Verträge sind eine Liste, mit Kosten, Kündigungstermin und dem Vermerk behalten, kündigen oder gekündigt",
    "Finanzen: sieben statt zehn Reiter. Monate und Tage sowie Import und Regeln liegen jeweils zusammen",
    "Edelmetalle liegen unter Finanzen › Vermögen, Abfall und Notvorrat unter Haus › Haushalt. Die Hinweise auf der Startseite bleiben",
    "Energie: Reiter „Zähler“ mit allen Ständen eines Monats auf einer Seite, mit letztem Stand und Verbrauch",
    "Haus: Die Zählerstände für die Nebenkosten kommen von selbst aus Energie",
    "Post: Ein kurzer Aussetzer beim Mailanbieter löst keine Warnung mehr aus, erst nach einer Stunde"]},
  {v:"3.7",d:"2026-12-28",t:"Mehr Felder füllen sich von selbst",neu:[
    "Steuer: Strom der Ferienwohnung aus dem Zwischenzähler, gezahlte Umsatzsteuer aus dem Konto, Vorschläge für Reparaturen, Einrichtung und Handwerker aus den abgelegten Rechnungen",
    "Energie: PV-, Speicher- und Verbrauchswerte ganzer Monate kommen ab Januar vom Raspberry Pi, ohne Solar-Export",
    "Energie: Zählerstände für Strombezug und Einspeisung werden zum Monatsende vorgeschlagen",
    "Haus: Der Strompreis für die Nebenkosten folgt dem hinterlegten Tarif",
    "Ferienwohnung: Vergleich mit Kleinunternehmerregelung"]},
  {v:"3.6",d:"2026-12-28",t:"Ferienwohnung: Vergleich mit Dauervermietung",neu:[
    "Neuer Reiter „Vergleich“: Was bleibt von der Ferienwohnung nach allen Kosten, Monat für Monat aufsummiert gegen die Miete einer Mietwohnung",
    "Dazu: ab welcher Auslastung sich die Ferienwohnung lohnt und was 60 % Auslastung bringen würden"]},
  {v:"3.5",d:"2026-12-28",t:"Energie: Gas und Wasser live vorbereitet",energie:"3.5",tun:"Raspberry Pi: Einrichtungsbefehl für Energie einmal ausführen",neu:[
    "Energie → Live: Kacheln und Diagramme für Strom, Gas und Wasser untereinander, umschaltbar auf Kosten in Euro – erscheint, sobald die Sensoren liefern",
    "Hinweis auf der Startseite, wenn nachts stundenlang Wasser läuft oder ein Zähler keine Werte mehr liefert",
    "Eingefrorene Stromwerte zählen als Lücke und nicht mehr als Verbrauch",
    "Zählerstände für Gas und Wasser werden zum Monatsende vorgeschlagen"]},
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
