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
if [ ! -s /etc/cockpit-energie.env ]; then
  echo "GitHub-Token mit Schreibrecht NUR auf das Daten-Repo (fine-grained, Contents: Read and write)."
  read -rsp "Token einfügen (wird nicht angezeigt) und Enter: " TOKEN < /dev/tty; echo
  if [ -z "$TOKEN" ]; then echo "Kein Token eingegeben - abgebrochen."; exit 1; fi
  printf 'COCKPIT_TOKEN=%s\n' "$TOKEN" | sudo tee /etc/cockpit-energie.env > /dev/null
  sudo chmod 600 /etc/cockpit-energie.env
  unset TOKEN
fi
echo "--- Testmessung ---"
sudo bash -c 'set -a; . /etc/cockpit-energie.env; set +a; /usr/bin/python3 /opt/cockpit-energie/cockpit_energie.py --test'
sudo systemctl daemon-reload
sudo systemctl enable cockpit-energie > /dev/null 2>&1
sudo systemctl restart cockpit-energie
sleep 3
systemctl is-active --quiet cockpit-energie && echo "OK: Dienst laeuft. Erste Werte im Cockpit nach spaetestens 15 Minuten." \
  || { echo "FEHLER: Dienst laeuft nicht. Protokoll:"; sudo journalctl -u cockpit-energie -n 20 --no-pager; }
echo "Protokoll ansehen:  journalctl -u cockpit-energie -f"
