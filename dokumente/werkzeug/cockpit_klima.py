#!/usr/bin/env python3
"""
Cockpit · Raumklima
Liest über die lokalen Hue Bridges die Temperatur, Batterie, Verbindung und Helligkeit der
Philips-Hue-Bewegungsmelder sowie den Schaltzustand der Lampen (an/aus, je Raum) und schreibt sie
alle 15 Minuten in die Datei klima.json im privaten Daten-Repo. Bewegung wird bewusst nicht gelesen. Das Cockpit zeigt sie unter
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
                                          eine (weitere) Bridge anmelden – runden Knopf drücken.
                                          Ist es eine schon bekannte Bridge mit neuer IP-Adresse,
                                          wird nur die Adresse geändert (kein Knopf nötig).
Hat eine Bridge eine neue IP-Adresse bekommen (z. B. nach einem Routerwechsel), sucht das Skript
sie selbst wieder (über discovery.meethue.com) und trägt die neue Adresse in hue_config.json ein.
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
# Auf dem Raspberry Pi liegen Zugangsdaten getrennt vom Programm (COCKPIT_ORDNER, siehe pi/install.sh)
ORDNER = Path(os.environ.get("COCKPIT_ORDNER") or HIER)
CONFIG_DATEI = ORDNER / "hue_config.json"
LOG_DATEI = ORDNER / "klima.log"
DATEI = "klima.json"           # im Daten-Repo
STANDARD_REPO = "realembo88/cockpit-daten"
SUCHE_URL = "https://discovery.meethue.com/"   # Philips: IP-Adressen der Bridges im eigenen Heimnetz
SUCHE_ABSTAND = 1800                           # höchstens alle 30 Min. fragen (Philips begrenzt die Abfragen)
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
    if os.environ.get("COCKPIT_ORDNER"):   # Pi: das Systemprotokoll (journalctl) reicht, schont die Speicherkarte
        return
    try:
        alt = LOG_DATEI.read_text(encoding="utf-8").splitlines() if LOG_DATEI.exists() else []
        LOG_DATEI.write_text("\n".join((alt + [zeile])[-300:]) + "\n", encoding="utf-8")
    except OSError:
        pass


# ---------------------------------------------------------------- Hue
def http_json(url, daten=None, header=None, bridge=False, methode=None, timeout=15):
    anfrage = urllib.request.Request(url, headers=header or {}, method=methode)
    if daten is not None:
        anfrage.data = json.dumps(daten).encode("utf-8")
        anfrage.add_header("Content-Type", "application/json")
    with urllib.request.urlopen(anfrage, timeout=timeout, context=BRIDGE_SSL if bridge else None) as antwort:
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


def config_speichern(cfg):
    CONFIG_DATEI.write_text(json.dumps(cfg, indent=2), encoding="utf-8")


def schluessel_gilt(ip, schluessel):
    """True, wenn unter dieser IP eine Bridge antwortet, die diesen Schlüssel kennt (der Schlüssel gilt nur an seiner Bridge)."""
    try:
        http_json(f"https://{ip}/clip/v2/resource/bridge", header={"hue-application-key": schluessel}, bridge=True, timeout=6)
        return True
    except (urllib.error.URLError, OSError, ValueError):
        return False


def bridges_im_netz(cfg):
    """IP-Adressen der Hue Bridges im eigenen Heimnetz laut Philips – höchstens alle 30 Min. neu gefragt."""
    if time.time() - cfg.get("suche_t", 0) < SUCHE_ABSTAND:
        return list(cfg.get("suche_ips") or [])
    try:
        liste = http_json(SUCHE_URL, timeout=10)
    except (urllib.error.URLError, OSError, ValueError):
        liste = []
    ips = [x.get("internalipaddress") for x in (liste if isinstance(liste, list) else []) if x.get("internalipaddress")]
    cfg["suche_t"], cfg["suche_ips"] = int(time.time()), ips
    return ips


def wiederfinden(cfg, b):
    """Sucht eine nicht erreichbare Bridge unter einer anderen IP. Liefert die neue IP oder None."""
    belegt = {x.get("ip") for x in cfg["bridges"] if x is not b}
    for ip in bridges_im_netz(cfg):
        if ip and ip != b.get("ip") and ip not in belegt and schluessel_gilt(ip, b["schluessel"]):
            return ip
    return None


def bridge_anmelden(ip):
    """Registriert das Skript an einer Bridge (runder Knopf). Speichert den Schlüssel in hue_config.json.
    Kennt eine schon eingerichtete Bridge ihren Schlüssel unter dieser IP, ist sie nur umgezogen: dann nur die IP ändern."""
    cfg = config_laden()
    for b in cfg["bridges"]:
        if schluessel_gilt(ip, b["schluessel"]):
            if b.get("ip") == ip:
                print(f"Bridge {ip} ist schon eingerichtet.")
            else:
                print(f"Bridge {ip} war bisher unter {b.get('ip')} eingetragen – Adresse geändert, kein Knopf nötig.")
                log(f"Bridge umgezogen: {b.get('ip')} → {ip} (von Hand)")
                cfg["bridges"] = [x for x in cfg["bridges"] if x is b or x.get("ip") != ip]
                b["ip"] = ip
                config_speichern(cfg)
            return True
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
            config_speichern(cfg)
            print("  Verbindung hergestellt und in hue_config.json gespeichert.")
            return True
        if eintrag.get("error", {}).get("type") != 101:  # 101 = Knopf noch nicht gedrückt
            print(f"  Fehler der Bridge: {eintrag.get('error')}")
            return False
        time.sleep(2)
    print("  Knopf nicht rechtzeitig gedrückt.")
    return False


def lux_aus(level):
    """Hue liefert die Helligkeit als 10000 × log10(lux) + 1."""
    try:
        return round(10 ** ((float(level) - 1) / 10000), 1)
    except (TypeError, ValueError, OverflowError):
        return None


def zusatz_lesen(basis, header, art):
    """Weitere Hue-Ressourcen; fehlt eine (ältere Bridge), einfach leer."""
    try:
        return http_json(f"{basis}/{art}", header=header, bridge=True).get("data", [])
    except (urllib.error.URLError, OSError, ValueError):
        return []


def bridge_lesen(bridge):
    """Liefert (Bridge-Name, [{id, name, grad, akku?, akkuStatus?, online?, lux?}], [Lampen]) – nur Melder mit gültigem Wert.
    Bewegung wird bewusst nicht gelesen (Treppenhaus und Ferienwohnung nutzen auch Mieter und Gäste)."""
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
    # je Gerät: Batterie, Verbindung, Helligkeit
    je_geraet = {}
    for x in zusatz_lesen(basis, header, "device_power"):
        ps = x.get("power_state") or {}
        je_geraet.setdefault((x.get("owner") or {}).get("rid"), {}).update({"akku": ps.get("battery_level"), "akkuStatus": ps.get("battery_state")})
    for x in zusatz_lesen(basis, header, "zigbee_connectivity"):
        je_geraet.setdefault((x.get("owner") or {}).get("rid"), {})["online"] = x.get("status") == "connected"
    for x in zusatz_lesen(basis, header, "light_level"):
        ll = x.get("light") or {}
        rep_ = ll.get("light_level_report") or {}
        lv = rep_.get("light_level", ll.get("light_level"))
        if lv is not None and ll.get("light_level_valid", True) is not False:
            je_geraet.setdefault((x.get("owner") or {}).get("rid"), {})["lux"] = lux_aus(lv)
    # Lampen mit Raum
    raum_von = {}
    for r in zusatz_lesen(basis, header, "room"):
        for c in r.get("children", []):
            raum_von[c.get("rid")] = (r.get("metadata") or {}).get("name", "")
    lampen = []
    for l in zusatz_lesen(basis, header, "light"):
        dev = (l.get("owner") or {}).get("rid")
        lampen.append({"n": (l.get("metadata") or {}).get("name") or namen.get(dev, "Lampe"), "raum": raum_von.get(dev, ""),
                       "an": bool((l.get("on") or {}).get("on")), "hell": round((l.get("dimming") or {}).get("brightness") or 0)})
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
        dev = (s.get("owner") or {}).get("rid")
        w = {"id": s["id"], "name": namen.get(dev, "Unbekannt"), "grad": float(grad)}
        w.update({k: v for k, v in (je_geraet.get(dev) or {}).items() if v is not None})
        werte.append(w)
    return bname or "Hue Bridge", werte, lampen


def alle_lesen(cfg):
    """Liefert (Melder, Fehler, Lampen, Namen der gelesenen Bridges)."""
    out, fehler, lampen, gelesen = [], [], [], []
    for b in cfg["bridges"]:
        try:
            try:
                bname, werte, lp = bridge_lesen(b)
            except (urllib.error.URLError, OSError, ValueError, KeyError) as weg:   # auch fremdes Gerät unter der alten IP
                neu = wiederfinden(cfg, b)
                if not neu:
                    raise weg
                log(f"Bridge umgezogen: {b.get('ip')} → {neu} – Adresse in hue_config.json geändert.")
                b["ip"] = neu
                bname, werte, lp = bridge_lesen(b)
            b["hue_name"] = bname.strip()
            for w in werte:
                w["bridge"] = bname
            for l in lp:
                l["bridge"] = bname
            out += werte
            lampen += lp
            gelesen.append(bname)
            print(f"  Bridge „{bname}“ unter {b.get('ip')}: {len(werte)} Melder")
        except urllib.error.HTTPError as e:
            fehler.append(f"Bridge {b.get('ip')}: " + ("Zugangsschlüssel ungültig – mit --bridge neu anmelden" if e.code in (401, 403) else f"Fehler {e.code}"))
        except (urllib.error.URLError, OSError, ValueError, KeyError) as e:
            fehler.append(f"Bridge {b.get('ip')} nicht erreichbar: {e}")
    return out, fehler, lampen, gelesen


# ---------------------------------------------------------------- GitHub (privates Daten-Repo)
def token_lesen():
    t = (os.environ.get("COCKPIT_KLIMA_TOKEN") or os.environ.get("COCKPIT_TOKEN") or "").strip()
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


def zusammenfuehren(datei, werte, jetzt=None, lampen=None, gelesen=None):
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
        for k in ("akku", "akkuStatus", "online", "lux"):
            if k in w:
                s[k] = w[k]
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
    d.update({"sensoren": sensoren, "werte": stunden, "tage": tage, "stand": ms, "quelle": os.environ.get("COCKPIT_QUELLE") or "pc"})
    if lampen is not None:   # Lichtstatus: nur der aktuelle Stand; Lampen nicht erreichter Bridges bleiben vom letzten Mal
        alt = [l for l in ((d.get("licht") or {}).get("lampen") or []) if l.get("bridge") not in (gelesen or [])]
        d["licht"] = {"stand": ms, "lampen": alt + lampen}
    return {"schema": "cockpit/1", "bereich": "klima", "updatedAt": ms, "data": d}


def hochladen(repo, token, werte, lampen=None, gelesen=None):
    for versuch in range(4):
        datei, sha = datei_holen(repo, token)
        neu = zusammenfuehren(datei, werte, lampen=lampen, gelesen=gelesen)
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
    vorher = json.dumps(cfg, sort_keys=True)
    werte, fehler, lampen, gelesen = alle_lesen(cfg)
    if json.dumps(cfg, sort_keys=True) != vorher:
        try:
            config_speichern(cfg)
        except OSError as e:
            log(f"WARNUNG: hue_config.json nicht gespeichert: {e}")
    for f in fehler:
        log("WARNUNG: " + f)
    if not werte:
        log("FEHLER: Keine Temperaturen gelesen.")
        return 1
    breite = max(len(w["name"]) for w in werte)
    for w in sorted(werte, key=lambda x: (x["bridge"], x["name"])):
        zus = "".join([f"  · Batterie {w['akku']} %" if w.get("akku") is not None else "", "  · offline" if w.get("online") is False else "",
                       f"  · {w['lux']:.0f} lx" if w.get("lux") is not None else ""])
        print(f"  {w['bridge'][:14]:<14}  {w['name']:<{breite}}  {w['grad']:5.1f} °C{zus}")
    an = [l for l in lampen if l.get("an")]
    print(f"\n  Lampen: {len(lampen)}, davon an: {len(an)}" + (" (" + ", ".join(l["n"] for l in an[:8]) + ")" if an else ""))
    if a.test:
        print("\n(--test: nichts hochgeladen)")
        return 0
    token = token_lesen()
    if not token:
        log("FEHLER: Umgebungsvariable COCKPIT_KLIMA_TOKEN fehlt – siehe Anleitung im Cockpit (Haus → Technik → Raumklima).")
        return 1
    repo = os.environ.get("COCKPIT_DATEN_REPO", "").strip() or STANDARD_REPO
    try:
        hochladen(repo, token, werte, lampen, gelesen)
    except (GitHubFehler, urllib.error.URLError, OSError, ValueError) as e:
        log("FEHLER: " + str(e))
        return 1
    log(f"OK: {len(werte)} Melder und {len(lampen)} Lampen gespeichert.")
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
