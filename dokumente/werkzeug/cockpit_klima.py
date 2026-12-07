#!/usr/bin/env python3
"""
Cockpit · Raumklima
Liest die Temperatur der Philips-Hue-Bewegungsmelder über die lokalen Hue Bridges und schreibt
Stundenwerte in die Datei klima.json im privaten Daten-Repo. Das Cockpit zeigt sie unter
Haus → Technik → 🌡 Raumklima an – auch unterwegs am Handy.

Benötigt nur Python 3.8+ (keine Zusatzpakete).

Was wo liegt (nichts davon steht im Code):
  hue_config.json            neben diesem Skript – IP-Adressen und Zugangsschlüssel der Bridges.
                             Bleibt nur auf diesem PC, gehört in kein Repo.
  COCKPIT_KLIMA_TOKEN        Windows-Umgebungsvariable mit einem GitHub-Token, der nur das Daten-Repo
                             lesen und schreiben darf. Wird nie ausgegeben und nie gespeichert.
  COCKPIT_DATEN_REPO         optional, Standard: realembo88/cockpit-daten
  klima.log                  neben diesem Skript – Protokoll der letzten Läufe

Aufruf:
  python cockpit_klima.py                 einmal messen und hochladen
  python cockpit_klima.py --test          nur messen und anzeigen, nichts hochladen
  python cockpit_klima.py --bridge 192.168.x.x
                                          eine (weitere) Bridge anmelden – runden Knopf drücken
Stündlich läuft es über die Aufgabe „Cockpit Raumklima“ (Cockpit-Raumklima-einrichten.bat).
"""

import argparse
import base64
import json
import os
import ssl
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path


def ohne_konsole_absichern():
    """Unter pythonw (Aufgabenplanung) gibt es keine Konsole – Ersatz einsetzen, sonst endet der Lauf ohne Spur."""
    for name, modus in (("stdout", "w"), ("stderr", "w"), ("stdin", "r")):
        if getattr(sys, name, None) is None:
            try:
                setattr(sys, name, open(os.devnull, modus, encoding="utf-8"))
            except OSError:
                pass


OHNE_KONSOLE = sys.stdout is None or sys.stdin is None
ohne_konsole_absichern()

HIER = Path(__file__).resolve().parent
CONFIG_DATEI = HIER / "hue_config.json"
LOG_DATEI = HIER / "klima.log"
DATEI = "klima.json"           # im Daten-Repo
STANDARD_REPO = "realembo88/cockpit-daten"
TAGE_STUNDENWERTE = 62         # ältere Tage werden zu Tageswerten (min, max, Mittel) zusammengefasst

# Die Bridge nutzt ein selbstsigniertes Zertifikat → Prüfung nur für die Bridge (Heimnetz) abschalten.
BRIDGE_SSL = ssl.create_default_context()
BRIDGE_SSL.check_hostname = False
BRIDGE_SSL.verify_mode = ssl.CERT_NONE


# ---------------------------------------------------------------- Protokoll
def log(text):
    zeile = datetime.now().strftime("%Y-%m-%d %H:%M:%S") + "  " + text
    try:
        print(text)
    except Exception:
        pass
    try:
        alt = LOG_DATEI.read_text(encoding="utf-8").splitlines() if LOG_DATEI.exists() else []
        LOG_DATEI.write_text("\n".join((alt + [zeile])[-300:]) + "\n", encoding="utf-8")
    except OSError:
        pass


# ---------------------------------------------------------------- Hue
def http_json(url, daten=None, header=None, bridge=False, methode=None):
    anfrage = urllib.request.Request(url, headers=header or {}, method=methode)
    if daten is not None:
        anfrage.data = json.dumps(daten).encode("utf-8")
        anfrage.add_header("Content-Type", "application/json")
    with urllib.request.urlopen(anfrage, timeout=15, context=BRIDGE_SSL if bridge else None) as antwort:
        return json.loads(antwort.read().decode("utf-8"))


def config_laden():
    if not CONFIG_DATEI.exists():
        return {"bridges": []}
    alt = json.loads(CONFIG_DATEI.read_text(encoding="utf-8"))
    if "bridges" in alt:
        return alt
    if "bridge_ip" in alt and "schluessel" in alt:  # altes Format mit einer Bridge
        return {"bridges": [{"ip": alt["bridge_ip"], "schluessel": alt["schluessel"]}]}
    return {"bridges": []}


def bridge_anmelden(ip):
    """Registriert das Skript an einer Bridge (runder Knopf). Speichert den Schlüssel in hue_config.json."""
    print(f"Bitte jetzt den runden Knopf auf der Bridge {ip} drücken ...")
    for _ in range(30):
        try:
            antwort = http_json(f"https://{ip}/api", daten={"devicetype": "cockpit_klima#pc", "generateclientkey": True}, bridge=True)
        except (urllib.error.URLError, OSError, ValueError) as fehler:
            print(f"  Bridge {ip} nicht erreichbar: {fehler}")
            return False
        eintrag = antwort[0]
        if "success" in eintrag:
            cfg = config_laden()
            cfg["bridges"] = [b for b in cfg["bridges"] if b.get("ip") != ip] + [{"ip": ip, "schluessel": eintrag["success"]["username"]}]
            CONFIG_DATEI.write_text(json.dumps(cfg, indent=2), encoding="utf-8")
            print("  Verbindung hergestellt und in hue_config.json gespeichert.")
            return True
        if eintrag.get("error", {}).get("type") != 101:  # 101 = Knopf noch nicht gedrückt
            print(f"  Fehler der Bridge: {eintrag.get('error')}")
            return False
        time.sleep(2)
    print("  Knopf nicht rechtzeitig gedrückt.")
    return False


def bridge_lesen(bridge):
    """Liefert (Bridge-Name, [{id, name, grad}]) – nur Melder mit gültigem Wert."""
    basis = f"https://{bridge['ip']}/clip/v2/resource"
    header = {"hue-application-key": bridge["schluessel"]}
    geraete = http_json(f"{basis}/device", header=header, bridge=True)["data"]
    namen = {g["id"]: (g.get("metadata") or {}).get("name", "Unbenannt") for g in geraete}
    bname = bridge.get("name")
    if not bname:
        for g in geraete:
            if any(s.get("rtype") == "bridge" for s in g.get("services", [])):
                bname = (g.get("metadata") or {}).get("name")
                break
    werte = []
    for s in http_json(f"{basis}/temperature", header=header, bridge=True)["data"]:
        if not s.get("enabled", True):
            continue
        t = s.get("temperature") or {}
        if t.get("temperature_valid") is False:
            continue
        bericht = t.get("temperature_report") or {}
        grad = bericht.get("temperature", t.get("temperature"))
        if grad is None:
            continue
        werte.append({"id": s["id"], "name": namen.get((s.get("owner") or {}).get("rid"), "Unbekannt"), "grad": float(grad)})
    return bname or "Hue Bridge", werte


def alle_lesen(cfg):
    out, fehler = [], []
    for b in cfg["bridges"]:
        try:
            bname, werte = bridge_lesen(b)
            for w in werte:
                w["bridge"] = bname
            out += werte
        except urllib.error.HTTPError as e:
            fehler.append(f"Bridge {b.get('ip')}: " + ("Zugangsschlüssel ungültig – mit --bridge neu anmelden" if e.code in (401, 403) else f"Fehler {e.code}"))
        except (urllib.error.URLError, OSError, ValueError, KeyError) as e:
            fehler.append(f"Bridge {b.get('ip')} nicht erreichbar: {e}")
    return out, fehler


# ---------------------------------------------------------------- GitHub (privates Daten-Repo)
def token_lesen():
    t = os.environ.get("COCKPIT_KLIMA_TOKEN", "").strip()
    if t or os.name != "nt":
        return t
    try:  # unter der Aufgabenplanung fehlt eine frisch gesetzte Variable manchmal in os.environ
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as k:
            return str(winreg.QueryValueEx(k, "COCKPIT_KLIMA_TOKEN")[0]).strip()
    except OSError:
        return ""


class GitHubFehler(Exception):
    pass


def gh(methode, url, token, daten=None):
    header = {"Authorization": "Bearer " + token, "Accept": "application/vnd.github+json",
              "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "cockpit-klima"}
    anfrage = urllib.request.Request(url, headers=header, method=methode)
    if daten is not None:
        anfrage.data = json.dumps(daten).encode("utf-8")
        anfrage.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(anfrage, timeout=30) as a:
            return a.status, json.loads(a.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as e:
        return e.code, {}


def datei_holen(repo, token):
    """Liefert (Inhalt als dict oder None, sha oder None)."""
    url = f"https://api.github.com/repos/{repo}/contents/{DATEI}"
    code, j = gh("GET", url, token)
    if code == 404:
        return None, None
    if code in (401, 403):
        raise GitHubFehler("GitHub lehnt den Token ab (abgelaufen oder ohne Schreibrecht auf das Daten-Repo).")
    if code != 200:
        raise GitHubFehler(f"GitHub antwortet mit {code}.")
    roh = base64.b64decode(j.get("content") or "").decode("utf-8") if j.get("content") else ""
    if not roh and j.get("download_url"):
        with urllib.request.urlopen(urllib.request.Request(j["download_url"], headers={"Authorization": "Bearer " + token}), timeout=30) as a:
            roh = a.read().decode("utf-8")
    return (json.loads(roh) if roh.strip() else None), j.get("sha")


def zusammenfuehren(datei, werte, jetzt=None):
    """Messwerte dieses Laufs in den Inhalt von klima.json eintragen (Einträge aus dem Cockpit bleiben unberührt)."""
    jetzt = jetzt or datetime.now()
    ms = int(jetzt.timestamp() * 1000)
    d = dict((datei or {}).get("data") or {})
    sensoren = dict(d.get("sensoren") or {})
    stunden = {k: dict(v) for k, v in (d.get("werte") or {}).items()}
    tage = {k: dict(v) for k, v in (d.get("tage") or {}).items()}
    tag, h = jetzt.strftime("%Y-%m-%d"), jetzt.hour
    for w in werte:
        s = dict(sensoren.get(w["id"]) or {})
        s.update({"name": w["name"], "bridge": w.get("bridge", ""), "c": round(w["grad"], 2), "t": ms})
        sensoren[w["id"]] = s
        reihe = list(stunden.setdefault(tag, {}).get(w["id"]) or [None] * 24)
        reihe[h] = round(w["grad"], 1)
        stunden[tag][w["id"]] = reihe
    grenze = (jetzt - timedelta(days=TAGE_STUNDENWERTE)).strftime("%Y-%m-%d")
    for t in [t for t in stunden if t < grenze]:
        for sid, reihe in stunden[t].items():
            v = [x for x in reihe if x is not None]
            if v:
                tage.setdefault(t, {})[sid] = [min(v), max(v), round(sum(v) / len(v), 1)]
        del stunden[t]
    d.update({"sensoren": sensoren, "werte": stunden, "tage": tage, "stand": ms})
    return {"schema": "cockpit/1", "bereich": "klima", "updatedAt": ms, "data": d}


def hochladen(repo, token, werte):
    for versuch in range(4):
        datei, sha = datei_holen(repo, token)
        neu = zusammenfuehren(datei, werte)
        text = json.dumps(neu, ensure_ascii=False, indent=1)
        body = {"message": "Raumklima: Messwerte " + datetime.now().strftime("%d.%m. %H:%M"),
                "content": base64.b64encode(text.encode("utf-8")).decode("ascii")}
        if sha:
            body["sha"] = sha
        code, _ = gh("PUT", f"https://api.github.com/repos/{repo}/contents/{DATEI}", token, body)
        if code in (200, 201):
            return
        if code in (409, 422):        # Datei hat sich inzwischen geändert (z. B. das Cockpit hat gespeichert) → neu holen
            time.sleep(2 + versuch * 2)
            continue
        if code in (401, 403, 404):
            raise GitHubFehler("GitHub lehnt das Schreiben ab – der Token braucht „Contents: Read and write“ auf dem Daten-Repo.")
        raise GitHubFehler(f"GitHub antwortet beim Speichern mit {code}.")
    raise GitHubFehler("Speichern mehrfach kollidiert – nächster Lauf versucht es wieder.")


# ---------------------------------------------------------------- Ablauf
def main():
    p = argparse.ArgumentParser(description="Hue-Temperaturen ins Cockpit (klima.json im Daten-Repo)")
    p.add_argument("--test", action="store_true", help="nur messen und anzeigen, nichts hochladen")
    p.add_argument("--bridge", action="append", help="Bridge-IP anmelden (runder Knopf), mehrfach möglich")
    p.add_argument("--aufgabe", action="store_true", help=argparse.SUPPRESS)   # Lauf aus der Aufgabenplanung
    a = p.parse_args()
    if a.bridge:
        for ip in a.bridge:
            bridge_anmelden(ip.strip())
    cfg = config_laden()
    if not cfg["bridges"]:
        log("FEHLER: Keine Bridge eingerichtet – hue_config.json neben das Skript legen oder mit --bridge 192.168.x.x anmelden.")
        return 1
    werte, fehler = alle_lesen(cfg)
    for f in fehler:
        log("WARNUNG: " + f)
    if not werte:
        log("FEHLER: Keine Temperaturen gelesen.")
        return 1
    breite = max(len(w["name"]) for w in werte)
    for w in sorted(werte, key=lambda x: (x["bridge"], x["name"])):
        print(f"  {w['bridge'][:14]:<14}  {w['name']:<{breite}}  {w['grad']:5.1f} °C")
    if a.test:
        print("\n(--test: nichts hochgeladen)")
        return 0
    token = token_lesen()
    if not token:
        log("FEHLER: Umgebungsvariable COCKPIT_KLIMA_TOKEN fehlt – siehe Anleitung im Cockpit (Haus → Technik → Raumklima).")
        return 1
    repo = os.environ.get("COCKPIT_DATEN_REPO", "").strip() or STANDARD_REPO
    try:
        hochladen(repo, token, werte)
    except (GitHubFehler, urllib.error.URLError, OSError, ValueError) as e:
        log("FEHLER: " + str(e))
        return 1
    log(f"OK: {len(werte)} Melder gespeichert.")
    return 0


if __name__ == "__main__":
    warten = len(sys.argv) == 1 and not OHNE_KONSOLE   # Doppelklick: Fenster offen lassen
    try:
        rc = main()
    except Exception as fehler:
        log(f"FEHLER: Unerwartet: {fehler!r}")
        rc = 1
    if warten:
        try:
            input("\nZum Schließen die Eingabetaste drücken ...")
        except EOFError:
            pass
    sys.exit(rc)
