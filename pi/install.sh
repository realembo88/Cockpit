#!/bin/bash
# Cockpit-Dienste auf dem Raspberry Pi einrichten: Raumklima, Post, Smoobu (zusätzlich zu Cockpit-Energie, evcc bleibt unberührt).
# Aufruf:  curl -fsSL https://realembo88.github.io/Cockpit/pi/install.sh | bash
# Erneut ausführen = aktualisieren oder etwas nachholen. Zugangsdaten bleiben erhalten.
set -e
BASIS="https://realembo88.github.io/Cockpit"
PROG=/opt/cockpit-dienste; ORDNER=/var/lib/cockpit-dienste; NUTZER=cockpit-dienste; TOKEN=/etc/cockpit-energie.env
echo "=== Cockpit-Dienste einrichten ==="
sudo -v < /dev/tty
if ! sudo test -s "$TOKEN"; then echo "Zuerst Cockpit-Energie einrichten (dort wird der GitHub-Token hinterlegt)."; exit 1; fi
command -v python3 > /dev/null || { sudo apt-get update; sudo apt-get install -y python3; }
id "$NUTZER" > /dev/null 2>&1 || sudo useradd --system --home-dir "$ORDNER" --shell /usr/sbin/nologin "$NUTZER"
sudo install -d -m 755 "$PROG"
sudo install -d -m 700 -o "$NUTZER" -g "$NUTZER" "$ORDNER"
hole() { sudo curl -fsSL "$BASIS/$1" -o "$2"; }
hole dokumente/werkzeug/cockpit_klima.py "$PROG/cockpit_klima.py"
hole dokumente/werkzeug/cockpit_post.py "$PROG/cockpit_post.py"
hole pi/cockpit_preise.py "$PROG/cockpit_preise.py"
hole pi/cockpit_smoobu.py "$PROG/cockpit_smoobu.py"
hole "pi/cockpit-dienst@.service" "/etc/systemd/system/cockpit-dienst@.service"
for n in klima post smoobu; do hole "pi/cockpit-$n.timer" "/etc/systemd/system/cockpit-$n.timer"; done
sudo systemctl daemon-reload

# vom PC kopierte Dateien aus dem Heimordner übernehmen (nur beim ersten Mal, die Kopie im Heimordner bleibt liegen)
KOPIE=""
for f in hue_config.json post_konten.json; do
  if [ -s "$HOME/$f" ]; then
    chmod 600 "$HOME/$f"; KOPIE="$KOPIE $f"
    sudo test -s "$ORDNER/$f" || { sudo install -m 600 -o "$NUTZER" -g "$NUTZER" "$HOME/$f" "$ORDNER/$f"; echo "Übernommen: $f"; }
  fi
done

laufen() { # Skript als Dienst-Benutzer mit Token und Ordner starten
  sudo bash -c 'set -a; . "$1"; COCKPIT_ORDNER="$2"; COCKPIT_QUELLE=pi; TZ=Europe/Berlin; set +a; cd "$2"; shift 2; exec runuser -u cockpit-dienste -- python3 "$@"' _ "$TOKEN" "$ORDNER" "$@"
}
lauf0() { laufen "$@" < /dev/null; }
# Geheime Eingabe liest dieses Skript selbst und reicht sie über die Standardeingabe weiter (steht so in keiner Prozessliste)
geheim() { GEHEIM=""; IFS= read -rsp "$1" GEHEIM < /dev/tty; echo > /dev/tty; }
post_passwoerter() {
  local id name host da zeilen="" liste
  liste="$(lauf0 "$PROG/cockpit_post.py" --konten)"
  echo "Passwörter eingeben (unsichtbar). Nur Enter lässt ein Postfach unverändert."
  while IFS=$'\t' read -r id name host da <&3; do
    [ "$host" = imap.gmail.com ] && echo "  (Gmail: App-Passwort, nicht das normale Passwort)"
    geheim "  $name: "
    if [ -n "$GEHEIM" ]; then zeilen="$zeilen$id"$'\t'"$GEHEIM"$'\n'; echo "    angenommen"; else echo "    unverändert ($da)"; fi
  done 3<<< "$liste"
  printf '%s' "$zeilen" | laufen "$PROG/cockpit_post.py" --passwoerter-stdin; zeilen=""; GEHEIM=""
}
frage() { local a; read -rp "$1 (j/N): " a < /dev/tty; [ "$a" = j ] || [ "$a" = J ]; }
aktiv() { systemctl is-enabled --quiet "cockpit-$1.timer" 2> /dev/null; }
an() {
  if sudo systemctl start "cockpit-dienst@$1.service"; then sudo systemctl enable --now "cockpit-$1.timer" > /dev/null 2>&1; echo "OK: $2 läuft."
  else echo "FEHLER bei $2:"; sudo journalctl -u "cockpit-dienst@$1" -n 8 --no-pager -o cat; fi
}

echo; echo "--- 1. Raumklima ---"
if ! sudo test -s "$ORDNER/hue_config.json"; then echo "Übersprungen: hue_config.json wurde noch nicht vom PC kopiert."
elif lauf0 "$PROG/cockpit_klima.py" --test; then an klima Raumklima
else echo "Übersprungen: Test nicht bestanden."; fi

echo; echo "--- 2. Post ---"
if ! sudo test -s "$ORDNER/post_konten.json"; then echo "Übersprungen: post_konten.json wurde noch nicht vom PC kopiert."
else
  if lauf0 "$PROG/cockpit_post.py" --konten | grep -q "fehlt$"; then post_passwoerter; fi
  until lauf0 "$PROG/cockpit_post.py" --test; do
    echo; frage "Mindestens ein Postfach klappt nicht (siehe oben). Passwörter noch einmal eingeben?" || break
    post_passwoerter
  done
  if ! lauf0 "$PROG/cockpit_post.py" --konten | grep -q "da$"; then echo "Post bleibt aus: noch kein Passwort hinterlegt."
  elif aktiv post || frage "Ist die Aufgabe „Cockpit Post“ am PC abgeschaltet? Dann startet die Post jetzt auf dem Pi"; then an post Post
  else echo "Post bleibt aus. Diesen Befehl einfach noch einmal ausführen, wenn es so weit ist."; fi
fi

echo; echo "--- 3. Smoobu ---"
if ! sudo test -s "$ORDNER/smoobu_zugang.json" && frage "Smoobu jetzt einrichten?"; then
  echo "Smoobu → Einstellungen → Erweitert → API-Schlüssel (Eingabe unsichtbar)"
  geheim "  API-Schlüssel: "; SCHLUESSEL="$GEHEIM"; geheim "  Secret: "
  printf '%s\n%s\n' "$SCHLUESSEL" "$GEHEIM" | laufen "$PROG/cockpit_smoobu.py" --einrichten-stdin || true; SCHLUESSEL=""; GEHEIM=""
fi
if ! sudo test -s "$ORDNER/smoobu_zugang.json"; then echo "Übersprungen: noch kein Zugang hinterlegt."
elif aktiv smoobu; then an smoobu Smoobu; sudo journalctl -u cockpit-dienst@smoobu --since "-2 min" --no-pager -o cat | grep -E "^(OK:|FEHLER|  )" || true
elif lauf0 "$PROG/cockpit_smoobu.py" --test; then
  if frage "Passt das so? Dann ab jetzt automatisch abgleichen"; then an smoobu Smoobu; else echo "Smoobu bleibt aus."; fi
fi

echo; echo "Fertig."
if [ -n "$KOPIE" ]; then echo "Im Heimordner liegen noch Kopien, die du jetzt löschen kannst:$KOPIE"; fi
