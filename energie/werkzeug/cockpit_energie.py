#!/usr/bin/env python3
"""Cockpit-Energie: liest evcc (PV, Speicher, Netz, Haus, Wallbox) alle 30 Sekunden und legt Viertelstunden- und Tageswerte ab.

Läuft dauerhaft auf dem Raspberry Pi neben evcc (systemd-Dienst „cockpit-energie“).
  • misst alle 30 s über http://localhost:7070/api/state (nur lesen, steuert nichts)
  • rechnet je Viertelstunde die Energie (Wh) und ihre Herkunft: Haus zuerst aus PV, dann Speicher, dann Netz;
    die Wallbox bekommt, was danach übrig ist (Entscheidung Dez. 2026)
  • speichert alles lokal (/var/lib/cockpit-energie/zustand.json) – auch ohne Internet geht nichts verloren
  • überträgt alle 15 Minuten energielive.json ins private Daten-Repo: Viertelstunden der letzten 7 Tage,
    Tagessummen für immer, aktueller Stand. Keine Zugangsdaten, keine Fahrzeug- oder Standortangaben.

Aufruf:
  python3 cockpit_energie.py            Dauerbetrieb (so startet ihn der Dienst)
  python3 cockpit_energie.py --test     einmal messen und anzeigen, nichts speichern oder übertragen
  python3 cockpit_energie.py --senden   gespeicherte Werte jetzt übertragen

Einstellungen (Umgebung, beim Dienst aus /etc/cockpit-energie.env):
  COCKPIT_TOKEN        GitHub-Token mit „Contents: Read and write“ nur auf dem Daten-Repo
  COCKPIT_DATEN_REPO   Standard realembo88/cockpit-daten
  EVCC_URL             Standard http://localhost:7070
  COCKPIT_ENERGIE_DIR  Standard /var/lib/cockpit-energie
Nur Python-Standardbibliothek.
"""
import argparse, base64, json, os, signal, sys, time, urllib.error, urllib.request
from datetime import datetime, timedelta
from pathlib import Path

REPO = os.environ.get("COCKPIT_DATEN_REPO", "realembo88/cockpit-daten").strip()
EVCC = os.environ.get("EVCC_URL", "http://localhost:7070").rstrip("/")
ORDNER = Path(os.environ.get("COCKPIT_ENERGIE_DIR", "/var/lib/cockpit-energie"))
DATEI = "energielive.json"
TAKT = 30                 # Sekunden zwischen zwei Messungen (evcc misst selbst alle 30 s)
LUECKE = 150              # längere Pausen werden nicht überbrückt, sondern als Lücke gezählt
TAGE_DETAIL = 7           # so viele Tage Viertelstundenwerte im Daten-Repo
TAGE_LOKAL = 400          # so lange behält der Pi die Viertelstunden lokal
LADUNGEN_ALLE = 3600      # Ladevorgänge (evcc /api/sessions) höchstens stündlich abholen
# Reihenfolge der Werte je Viertelstunde (Wh) – steht auch in der Datei, damit das Cockpit sie lesen kann
FELDER = ["pv", "haus", "wb", "bezug", "einsp", "akkuLaden", "akkuEntl",
          "hausPv", "hausAkku", "hausNetz", "wbPv", "wbAkku", "wbNetz", "sek"]
LAUF = True


def log(text):
    print(datetime.now().strftime("%Y-%m-%d %H:%M:%S") + "  " + text, flush=True)


# ---------------------------------------------------------------- Messen
def ladungen_lesen():
    """Abgeschlossene Ladevorgänge aus evcc, schlank: nur was der Reiter Wallbox braucht (keine Kennungen, kein Kilometerstand)."""
    with urllib.request.urlopen(urllib.request.Request(EVCC + "/api/sessions", headers={"Accept": "application/json"}), timeout=20) as a:
        j = json.loads(a.read().decode("utf-8"))
    if isinstance(j, dict):
        j = j.get("result", [])
    titel = lambda v: (v.get("title") or v.get("name") or "") if isinstance(v, dict) else (v if isinstance(v, str) else "")
    out = []
    for s in j if isinstance(j, list) else []:
        if not isinstance(s, dict) or not s.get("created") or not s.get("finished") or str(s.get("finished")).startswith("0001"):
            continue                    # läuft noch – kommt beim nächsten Abruf vollständig
        e = s.get("chargedEnergy")
        if not isinstance(e, (int, float)) or e <= 0:
            continue
        x = {k: s.get(k) for k in ("created", "finished", "chargedEnergy", "solarPercentage", "price", "pricePerKWh") if s.get(k) is not None}
        x["vehicle"], x["loadpoint"] = titel(s.get("vehicle")), titel(s.get("loadpoint"))
        out.append(x)
    return out


def evcc_lesen():
    with urllib.request.urlopen(urllib.request.Request(EVCC + "/api/state", headers={"Accept": "application/json"}), timeout=10) as a:
        j = json.loads(a.read().decode("utf-8"))
    j = j.get("result", j)            # ältere evcc-Versionen packen alles in "result"
    zahl = lambda v: float(v) if isinstance(v, (int, float)) else 0.0
    grid = j.get("grid")
    netz = zahl(grid.get("power")) if isinstance(grid, dict) else zahl(j.get("gridPower"))
    bat = j.get("battery")
    akku = zahl(bat.get("power")) if isinstance(bat, dict) else zahl(j.get("batteryPower"))
    soc = bat.get("soc") if isinstance(bat, dict) else j.get("batterySoc")
    wb = sum(zahl(lp.get("chargePower")) for lp in (j.get("loadpoints") or []) if isinstance(lp, dict))
    return {"pv": max(0.0, zahl(j.get("pvPower"))), "netz": netz, "akku": akku, "haus": max(0.0, zahl(j.get("homePower"))),
            "wb": max(0.0, wb), "soc": soc if isinstance(soc, (int, float)) else None,
            "tarif": {"bezug": j.get("tariffGrid"), "einsp": j.get("tariffFeedIn")}}


def aufteilen(m):
    """Leistung (W) eines Augenblicks auf Herkunft verteilen. evcc: Netz + = Bezug, Speicher + = Entladen."""
    bezug, einsp = max(m["netz"], 0.0), max(-m["netz"], 0.0)
    entl, laden = max(m["akku"], 0.0), max(-m["akku"], 0.0)
    haus, wb = m["haus"], m["wb"]
    pv_direkt = max(0.0, min(m["pv"], haus + wb + laden + einsp) - laden - einsp)   # PV, die gerade verbraucht wird
    quellen = [pv_direkt, entl, bezug]
    def nehmen(bedarf):
        teil = []
        for i in range(3):
            x = min(bedarf, quellen[i]); quellen[i] -= x; bedarf -= x; teil.append(x)
        teil[2] += bedarf          # Messabweichungen landen beim Netz
        return teil
    h = nehmen(haus)               # Wohnungen zuerst …
    w = nehmen(wb)                 # … die Wallbox bekommt den Rest
    return [m["pv"], haus, wb, bezug, einsp, laden, entl, h[0], h[1], h[2], w[0], w[1], w[2]]


# ---------------------------------------------------------------- Zustand
def zustand_laden():
    p = ORDNER / "zustand.json"
    try:
        z = json.loads(p.read_text(encoding="utf-8"))
        if isinstance(z, dict) and "q" in z:
            return z
    except (OSError, ValueError):
        pass
    return {"q": {}, "letzte": None, "gesendet": 0, "live": None, "tarif": None}


def zustand_speichern(z):
    ORDNER.mkdir(parents=True, exist_ok=True)
    tmp = ORDNER / "zustand.json.neu"
    tmp.write_text(json.dumps(z, separators=(",", ":")), encoding="utf-8")
    tmp.replace(ORDNER / "zustand.json")


def einbuchen(z, m, jetzt):
    """Messung m zum Zeitpunkt jetzt (Sekunden) integrieren: Leistung der letzten Messung × Dauer, aufgeteilt auf Viertelstunden."""
    alt = z.get("letzte")
    z["letzte"] = {"t": jetzt, "w": aufteilen(m)}
    z["live"] = {"t": int(jetzt * 1000), "pv": round(m["pv"]), "netz": round(m["netz"]), "akku": round(m["akku"]),
                 "haus": round(m["haus"]), "wb": round(m["wb"]), "soc": m["soc"]}
    if m["tarif"].get("bezug") is not None:
        z["tarif"] = m["tarif"]
    if not alt or not (0 < jetzt - alt["t"] <= LUECKE):
        return
    t, w = alt["t"], alt["w"]
    while t < jetzt:                         # Abschnitt an Viertelstundengrenzen teilen
        d = datetime.fromtimestamp(t)
        ende = (d.replace(minute=(d.minute // 15) * 15, second=0, microsecond=0) + timedelta(minutes=15)).timestamp()
        bis = min(jetzt, ende)
        tag, qi = d.strftime("%Y-%m-%d"), (d.hour * 60 + d.minute) // 15
        reihe = z["q"].setdefault(tag, [None] * 96)
        e = reihe[qi] or [0.0] * len(FELDER)
        dt = bis - t
        for i, p in enumerate(w):
            e[i] += p * dt / 3600.0
        e[-1] += dt
        reihe[qi] = e
        t = bis


def aufraeumen(z, heute):
    grenze = (heute - timedelta(days=TAGE_LOKAL)).strftime("%Y-%m-%d")
    for tag in [t for t in z["q"] if t < grenze]:
        del z["q"][tag]


# ---------------------------------------------------------------- Übertragen
def gh(methode, url, token, daten=None):
    anfrage = urllib.request.Request(url, method=methode, headers={
        "Authorization": "Bearer " + token, "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "cockpit-energie"})
    if daten is not None:
        anfrage.data = json.dumps(daten).encode("utf-8")
        anfrage.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(anfrage, timeout=30) as a:
            return a.status, json.loads(a.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as e:
        return e.code, {}


def tagessumme(reihe):
    s = [0.0] * len(FELDER)
    for e in reihe:
        if e:
            for i, v in enumerate(e):
                s[i] += v
    return s


def datei_bauen(z, alt, jetzt):
    heute = datetime.fromtimestamp(jetzt)
    grenze = (heute - timedelta(days=TAGE_DETAIL)).strftime("%Y-%m-%d")
    rund = lambda e: None if e is None else [round(v) if i < len(FELDER) - 1 else int(v) for i, v in enumerate(e)]
    q = {t: [rund(e) for e in r] for t, r in z["q"].items() if t >= grenze}
    tage = dict(((alt or {}).get("data") or {}).get("tage") or {})      # ältere Tage (z. B. vor einer Neuinstallation) bleiben
    for t, r in z["q"].items():
        tage[t] = rund(tagessumme(r))
    ms = int(jetzt * 1000)
    data = {"felder": FELDER, "stand": ms, "live": z.get("live"), "tarif": z.get("tarif"), "q": q, "tage": tage,
            "regel": "Haus zuerst aus PV, dann Speicher, dann Netz; Wallbox erhält den Rest",
            "ladungen": z.get("ladungen") if z.get("ladungen") is not None else ((alt or {}).get("data") or {}).get("ladungen") or [],
            "ladungenStand": int(z.get("ladungenT", 0) * 1000) or ((alt or {}).get("data") or {}).get("ladungenStand")}
    return {"schema": "cockpit/1", "bereich": "energielive", "updatedAt": ms, "data": data}


def senden(z, token):
    url = f"https://api.github.com/repos/{REPO}/contents/{DATEI}"
    for versuch in range(3):
        code, j = gh("GET", url, token)
        alt, sha = None, None
        if code == 200:
            sha = j.get("sha")
            try:
                alt = json.loads(base64.b64decode(j.get("content", "")).decode("utf-8"))
            except ValueError:
                alt = None
        elif code in (401, 403):
            raise RuntimeError("GitHub lehnt den Token ab (Lesen).")
        neu = datei_bauen(z, alt, time.time())
        body = {"message": "Energie: Stand " + datetime.now().strftime("%d.%m. %H:%M"),
                "content": base64.b64encode(json.dumps(neu, ensure_ascii=False, separators=(",", ":")).encode("utf-8")).decode("ascii")}
        if sha:
            body["sha"] = sha
        code, _ = gh("PUT", url, token, body)
        if code in (200, 201):
            z["gesendet"] = time.time()
            return True
        if code in (409, 422):
            time.sleep(3 + versuch * 3)
            continue
        raise RuntimeError(f"GitHub antwortet beim Speichern mit {code}" + (" – Token braucht Schreibrecht aufs Daten-Repo." if code in (401, 403, 404) else "."))
    return False


# ---------------------------------------------------------------- Ablauf
def beenden(*_):
    global LAUF
    LAUF = False


def main():
    ap = argparse.ArgumentParser(description="evcc-Werte ins Cockpit (energielive.json)")
    ap.add_argument("--test", action="store_true")
    ap.add_argument("--senden", action="store_true")
    a = ap.parse_args()
    if a.test:
        m = evcc_lesen()
        f = aufteilen(m)
        print(f"  PV {m['pv']:.0f} W · Haus {m['haus']:.0f} W · Wallbox {m['wb']:.0f} W · Netz {m['netz']:+.0f} W (+ Bezug) · "
              f"Speicher {m['akku']:+.0f} W (+ Entladen), {m['soc']} %")
        print(f"  Haus aus PV {f[7]:.0f} W, Speicher {f[8]:.0f} W, Netz {f[9]:.0f} W · Wallbox aus PV {f[10]:.0f} W, Speicher {f[11]:.0f} W, Netz {f[12]:.0f} W")
        try:
            print(f"  Ladevorgänge in evcc: {len(ladungen_lesen())} abgeschlossen")
        except (urllib.error.URLError, OSError, ValueError) as e:
            print("  Ladevorgänge nicht lesbar: " + e.__class__.__name__)
        print("  Token: " + ("vorhanden" if os.environ.get("COCKPIT_TOKEN") else "FEHLT (COCKPIT_TOKEN)") + f" · Daten-Repo {REPO}")
        return 0
    token = os.environ.get("COCKPIT_TOKEN", "").strip()
    if not token:
        log("FEHLER: COCKPIT_TOKEN fehlt (/etc/cockpit-energie.env).")
        return 1
    z = zustand_laden()
    if a.senden:
        senden(z, token)
        zustand_speichern(z)
        log("Übertragen.")
        return 0
    signal.signal(signal.SIGTERM, beenden)
    signal.signal(signal.SIGINT, beenden)
    log(f"Start – evcc {EVCC}, Daten-Repo {REPO}, lokal {ORDNER}")
    fehler_evcc = 0
    while LAUF:
        jetzt = time.time()
        try:
            einbuchen(z, evcc_lesen(), jetzt)
            fehler_evcc = 0
        except (urllib.error.URLError, OSError, ValueError) as e:
            fehler_evcc += 1
            if fehler_evcc in (1, 10, 100) or fehler_evcc % 1000 == 0:
                log(f"evcc nicht erreichbar ({e.__class__.__name__}) – Messung fehlt, wird als Lücke gezählt.")
        d = datetime.fromtimestamp(jetzt)
        viertel = d.minute % 15 == 0 and d.second < TAKT
        if (viertel and jetzt - z.get("gesendet", 0) > 60) or jetzt - z.get("gesendet", 0) > 20 * 60:
            aufraeumen(z, d)
            if jetzt - z.get("ladungenT", 0) > LADUNGEN_ALLE:
                try:
                    z["ladungen"], z["ladungenT"] = ladungen_lesen(), jetzt
                except (urllib.error.URLError, OSError, ValueError) as e:
                    log(f"Ladevorgänge nicht lesbar ({e.__class__.__name__}) – nächster Versuch in einer Stunde.")
                    z["ladungenT"] = jetzt
            try:
                senden(z, token)
            except (RuntimeError, urllib.error.URLError, OSError) as e:
                log("Übertragen fehlgeschlagen, nächster Versuch in 15 Min.: " + str(e))
                z["gesendet"] = jetzt - 5 * 60     # nicht jede Runde neu versuchen
            zustand_speichern(z)
        elif d.second < TAKT and d.minute % 5 == 0:
            zustand_speichern(z)
        time.sleep(max(1.0, TAKT - (time.time() - jetzt)))
    zustand_speichern(z)
    log("Beendet.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
