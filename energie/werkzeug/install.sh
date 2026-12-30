#!/bin/bash
# Cockpit-Energie auf dem Raspberry Pi einrichten (neben evcc).
# Aufruf:  curl -fsSL https://realembo88.github.io/Cockpit/energie/werkzeug/install.sh | bash
# Erneut ausführen = Skript aktualisieren (der Token bleibt erhalten).
set -e
BASIS="https://realembo88.github.io/Cockpit/energie/werkzeug"
echo "=== Cockpit-Energie einrichten ==="
sudo mkdir -p /opt/cockpit-energie
sudo curl -fsSL "$BASIS/cockpit_energie.py" -o /opt/cockpit-energie/cockpit_energie.py
sudo curl -fsSL "$BASIS/cockpit-energie.service" -o /etc/systemd/system/cockpit-energie.service
# Wache: startet evcc neu, wenn es die Wallbox nicht mehr lesen kann
sudo curl -fsSL "$BASIS/evcc_wache.py" -o /opt/cockpit-energie/evcc_wache.py
sudo curl -fsSL "$BASIS/cockpit-wache.service" -o /etc/systemd/system/cockpit-wache.service
sudo curl -fsSL "$BASIS/cockpit-wache.timer" -o /etc/systemd/system/cockpit-wache.timer
if [ ! -s /etc/cockpit-energie.env ]; then
  echo "GitHub-Token mit Schreibrecht NUR auf das Daten-Repo (fine-grained, Contents: Read and write)."
  read -rsp "Token einfügen (wird nicht angezeigt) und Enter: " TOKEN < /dev/tty; echo
  if [ -z "$TOKEN" ]; then echo "Kein Token eingegeben - abgebrochen."; exit 1; fi
  printf 'COCKPIT_TOKEN=%s\n' "$TOKEN" | sudo tee /etc/cockpit-energie.env > /dev/null
  sudo chmod 600 /etc/cockpit-energie.env
  unset TOKEN
fi
# Gas und Wasser (optional):  curl -fsSL …/install.sh | bash -s -- --zaehler
if [ "$1" = "--zaehler" ]; then
  setze() { # Zeile in der Umgebungsdatei ersetzen oder anfügen (Schlüssel, Wert)
    sudo install -m 600 /dev/null /etc/cockpit-energie.neu      # erst leer und geschützt anlegen, dann füllen
    { sudo grep -v "^$1=" /etc/cockpit-energie.env || true; printf '%s="%s"\n' "$1" "$2"; } | sudo tee /etc/cockpit-energie.neu > /dev/null
    sudo mv /etc/cockpit-energie.neu /etc/cockpit-energie.env
  }
  for art in GAS WASSER; do
    echo; echo "--- $art ---"
    if sudo grep -q "^COCKPIT_$art=" /etc/cockpit-energie.env; then echo "Ist schon eingerichtet."; fi
    read -rp "IP-Adresse des Boards (Enter = nichts ändern): " IP < /dev/tty
    if [ -z "$IP" ]; then continue; fi
    if ! [[ "$IP" =~ ^[A-Za-z0-9.-]+(:[0-9]+)?$ ]]; then echo "Das ist keine gültige Adresse - übersprungen."; continue; fi
    echo "Messwerte des Boards:"
    if ! python3 /opt/cockpit-energie/cockpit_energie.py --board "$IP"; then echo "Übersprungen."; continue; fi
    NAME="Gas Impulse"
    if [ "$art" = WASSER ]; then
      echo "Welcher Messwert ist der Gesamtverbrauch oder Zählerstand? Namen genau so eingeben, ohne den Wert dahinter."
      read -rp "Name: " NAME < /dev/tty
      NAME="$(printf '%s' "$NAME" | tr -d ';"\\$`')"
      if [ -z "$NAME" ]; then echo "Übersprungen."; continue; fi
    fi
    if [ "$art" = GAS ]; then setze COCKPIT_GAS "$IP;$NAME;0.01"; else setze COCKPIT_WASSER "$IP;$NAME"; fi
    echo "Gespeichert."
  done
fi
echo "--- Testmessung ---"
sudo bash -c 'set -a; . /etc/cockpit-energie.env; set +a; /usr/bin/python3 /opt/cockpit-energie/cockpit_energie.py --test'
sudo /usr/bin/python3 /opt/cockpit-energie/evcc_wache.py --test
sudo systemctl daemon-reload
# Nicht erfasste Ladung nachbuchen:  … | bash -s -- --ladung "2027-01-05 22:00" "2027-01-06 01:30" 26,5
if [ "$1" = "--ladung" ]; then
  echo "--- Ladung umbuchen ---"
  sudo systemctl stop cockpit-energie || true
  sudo env TZ=Europe/Berlin /usr/bin/python3 /opt/cockpit-energie/cockpit_energie.py --ladung "$2" "$3" "$4" || true
fi
sudo systemctl enable cockpit-energie > /dev/null 2>&1
sudo systemctl restart cockpit-energie
sudo systemctl enable --now cockpit-wache.timer > /dev/null 2>&1
sudo systemctl start cockpit-wache && echo "OK: Wallbox-Wache laeuft (alle 5 Minuten)." || echo "FEHLER: Wallbox-Wache. Protokoll: sudo journalctl -u cockpit-wache -n 20"
sleep 3
systemctl is-active --quiet cockpit-energie && echo "OK: Dienst laeuft. Erste Werte im Cockpit nach spaetestens 15 Minuten." \
  || { echo "FEHLER: Dienst laeuft nicht. Protokoll:"; sudo journalctl -u cockpit-energie -n 20 --no-pager; }
echo "Protokoll ansehen:  journalctl -u cockpit-energie -f"
