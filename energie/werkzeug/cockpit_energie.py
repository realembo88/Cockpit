#!/usr/bin/env python3
"""Cockpit-Energie: liest evcc (PV, Speicher, Netz, Haus, Wallbox) alle 30 Sekunden und legt Viertelstunden- und Tageswerte ab.

Läuft dauerhaft auf dem Raspberry Pi neben evcc (systemd-Dienst „cockpit-energie“).
  • misst alle 30 s über http://localhost:7070/api/state (nur lesen, steuert nichts)
  • rechnet je Viertelstunde die Energie (Wh) und ihre Herkunft: Haus zuerst aus PV, dann Speicher, dann Netz;
    die Wallbox bekommt, was danach übrig ist (Entscheidung Dez. 2026)
  • speichert alles lokal (/var/lib/cockpit-energie/zustand.json) – auch ohne Internet geht nichts verloren
  • überträgt alle 15 Minuten energielive.json ins private Daten-Repo: Viertelstunden der letzten 7 Tage,
    Tagessummen für immer, aktueller Stand. Keine Zugangsdaten, keine Fahrzeug- oder Standortangaben.
  • erkennt eingefrorene evcc-Werte (z. B. Wechselrichter nicht erreichbar) und zählt sie als Lücke statt als Verbrauch
  • liest auf Wunsch Gas- und Wasserzähler über ESPHome-Boards im Heimnetz (http://<Adresse>/events, nur lesen)

Aufruf:
  python3 cockpit_energie.py            Dauerbetrieb (so startet ihn der Dienst)
  python3 cockpit_energie.py --test     einmal messen und anzeigen, nichts speichern oder übertragen
  python3 cockpit_energie.py --senden   gespeicherte Werte jetzt übertragen
  python3 cockpit_energie.py --ladung VON BIS KWH   nicht erfasste Ladung vom Haus auf die Wallbox umbuchen (Zeiten "JJJJ-MM-TT HH:MM"),
                                                    der Dienst muss dabei angehalten sein (macht install.sh --ladung)
  python3 cockpit_energie.py --board ADRESSE   Messwerte eines ESPHome-Boards anzeigen

Einstellungen (Umgebung, beim Dienst aus /etc/cockpit-energie.env):
  COCKPIT_TOKEN        GitHub-Token mit „Contents: Read and write“ nur auf dem Daten-Repo
  COCKPIT_DATEN_REPO   Standard realembo88/cockpit-daten
  EVCC_URL             Standard http://localhost:7070
  COCKPIT_ENERGIE_DIR  Standard /var/lib/cockpit-energie
  COCKPIT_GAS          "Adresse;Name des Messwerts;m³ je Einheit", z. B. "192.0.2.10;Gas Impulse;0.01"
  COCKPIT_WASSER       "Adresse;Name des Messwerts;Liter je Einheit"
Nur Python-Standardbibliothek.
"""
import argparse, base64, http.client, json, os, re, signal, sys, time, urllib.error, urllib.request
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
VERSION = "3.11"
WACHE = Path(os.environ.get("COCKPIT_WACHE_DIR", "/var/lib/cockpit-wache")) / "stand.json"      # schreibt evcc_wache.py
STARR = 600               # evcc liefert so lange exakt dieselben Werte → Quelle hängt, ab da als Lücke zählen
FENSTER = 600             # „jetzt“ bei Gas und Wasser = Menge der letzten 10 Minuten
# größte glaubhafte Menge je Stunde (Gas m³, Wasser Liter): darüber wurde der Zähler umgestellt, nicht verbraucht
ZAEHLER = {"gas": {"e": "m3", "max": 12.0, "stellen": 3}, "wasser": {"e": "l", "max": 8000.0, "stellen": 1}}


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


# ---------------------------------------------------------------- Gas und Wasser (ESPHome-Boards)
def kennung(text):
    """„sensor-gas_impulse“, „sensor/Gas Impulse“ und „Gas Impulse“ gelten als derselbe Messwert."""
    t = re.sub(r"^(sensor|text_sensor|number)[-/]", "", str(text or "").strip(), flags=re.I).lower()
    return re.sub(r"[^a-z0-9]+", "_", t.translate(str.maketrans({"ä": "a", "ö": "o", "ü": "u", "ß": "s"}))).strip("_")


def board_lesen(adresse, gesucht=None, dauer=8.0):
    """Alle Messwerte eines ESPHome-Boards: Beim Verbinden mit /events schickt es sofort jeden aktuellen Stand.
    gesucht = Kennungen, nach denen nicht weiter gewartet werden muss. Ergebnis {kennung: {name, wert, text}}."""
    adresse = re.sub(r"^https?://", "", adresse.strip()).strip("/")
    v = http.client.HTTPConnection(adresse, timeout=5)
    werte, ende = {}, time.monotonic() + dauer
    try:
        v.request("GET", "/events", headers={"Accept": "text/event-stream"})
        a = v.getresponse()
        if a.status != 200:
            raise OSError(f"Antwort {a.status}")
        while time.monotonic() < ende:
            try:
                zeile = a.readline(65536)
            except TimeoutError:
                break
            if not zeile:
                break
            if not zeile.startswith(b"data:"):
                continue
            try:
                j = json.loads(zeile[5:].decode("utf-8", "replace"))
            except ValueError:
                continue
            if not isinstance(j, dict) or not isinstance(j.get("value"), (int, float)) or isinstance(j.get("value"), bool):
                continue
            eintrag = {"name": j.get("name") or re.sub(r"^sensor[-/]", "", str(j.get("id", ""))), "wert": float(j["value"]), "text": str(j.get("state", ""))}
            for k in {kennung(j.get("id")), kennung(j.get("name"))} - {""}:
                werte[k] = eintrag
            if gesucht and all(g in werte for g in gesucht):
                break
    except http.client.HTTPException as e:
        raise OSError(e.__class__.__name__) from e
    finally:
        v.close()
    return werte


def zaehler_konfig():
    out = {}
    for art in ZAEHLER:
        t = [x.strip() for x in os.environ.get("COCKPIT_" + art.upper(), "").split(";")]
        if len(t) < 2 or not t[0] or not t[1]:
            continue
        try:
            f = float(t[2].replace(",", ".")) if len(t) > 2 and t[2] else 0.0
        except ValueError:
            f = 0.0
        out[art] = {"adresse": t[0], "name": t[1], "faktor": f}
    return out


def faktor_aus(art, text):
    """Einheit aus der Anzeige des Boards („599.94 m³“, „12 L“) – nur, wenn kein Faktor eingestellt ist."""
    m = re.search(r"(m³|m3|dm³|liter|l)\s*$", str(text).strip(), re.I)
    kubik = bool(m) and m.group(1).lower() in ("m³", "m3")
    if art == "gas":
        return 1.0 if kubik else 0.01
    return 1000.0 if kubik else 1.0


def zaehler_einbuchen(z, art, stand, laufzeit, jetzt):
    """Zählerstand (m³ bzw. Liter) buchen: Zuwachs seit der letzten Ablesung. Nach einem Neustart des Boards beginnt es bei 0
    (erkennbar an der Laufzeit), dann ist der neue Stand selbst der Zuwachs. Zuwachs aus Ausfallzeiten geht nicht verloren,
    er wird gleichmäßig auf die Lücke verteilt."""
    g = z.setdefault("zaehler", {}).setdefault(art, {"q": {}})
    alt, t0 = g.get("stand"), g.get("t")
    g["stand"], g["t"], g["ok"] = stand, jetzt, int(jetzt * 1000)
    if alt is None or t0 is None or jetzt <= t0:
        return 0.0
    dt = jetzt - t0
    neustart = laufzeit is not None and laufzeit < dt - 5
    menge = stand if neustart or (laufzeit is not None and stand < alt) else stand - alt
    if menge < 0 or menge > ZAEHLER[art]["max"] * max(dt, 120.0) / 3600.0:
        log(f"{art}: Sprung von {alt:g} auf {stand:g} nicht als Verbrauch gezählt (Zähler umgestellt?).")
        menge = 0.0
    def buchen(d, m, sek):
        reihe = g["q"].setdefault(d.strftime("%Y-%m-%d"), [None] * 96)
        i = (d.hour * 60 + d.minute) // 15
        e = reihe[i] or [0.0, 0.0]
        reihe[i] = [e[0] + m, e[1] + sek]
    if dt <= LUECKE:
        buchen(datetime.fromtimestamp(jetzt), menge, dt)
    else:
        t = t0
        while t < jetzt:
            d = datetime.fromtimestamp(t)
            bis = min(jetzt, (d.replace(minute=(d.minute // 15) * 15, second=0, microsecond=0) + timedelta(minutes=15)).timestamp())
            buchen(d, menge * (bis - t) / dt, 0.0)
            t = bis
    g["fen"] = [x for x in g.get("fen", []) if x[0] > jetzt - FENSTER] + ([[jetzt, menge]] if menge and dt <= LUECKE else [])
    return menge


ZFEHLER = {}


def zaehler_lesen(z, konfig):
    for art, k in konfig.items():
        name = kennung(k["name"])
        try:
            w = board_lesen(k["adresse"], [name, "laufzeit"] if art == "gas" else [name])
            if name not in w:
                raise ValueError(f"Messwert „{k['name']}“ nicht gefunden")
            e = w[name]
            lz = w.get("laufzeit", {}).get("wert") if art == "gas" else None
            zaehler_einbuchen(z, art, e["wert"] * (k["faktor"] or faktor_aus(art, e["text"])), lz, time.time())
            if ZFEHLER.pop(art, 0):
                log(f"{art}: Board wieder erreichbar.")
        except (OSError, ValueError) as e:
            ZFEHLER[art] = ZFEHLER.get(art, 0) + 1
            z.setdefault("zaehler", {}).setdefault(art, {"q": {}})
            if ZFEHLER[art] in (1, 100) or ZFEHLER[art] % 1000 == 0:
                log(f"{art}: Board nicht lesbar ({e}).")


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
    werte = [m["pv"], m["netz"], m["akku"], m["haus"]]
    if (z.get("starr") or {}).get("w") != werte:
        z["starr"] = {"w": werte, "t": jetzt}
    starr = jetzt - z["starr"]["t"] >= STARR
    z["letzte"] = None if starr else {"t": jetzt, "w": aufteilen(m)}
    z["live"] = {"t": int(jetzt * 1000), "pv": round(m["pv"]), "netz": round(m["netz"]), "akku": round(m["akku"]),
                 "haus": round(m["haus"]), "wb": round(m["wb"]), "soc": m["soc"]}
    if starr:
        z["live"]["starr"] = int(z["starr"]["t"] * 1000)
    if m["tarif"].get("bezug") is not None:
        z["tarif"] = m["tarif"]
    if starr or not alt or not (0 < jetzt - alt["t"] <= LUECKE):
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


def umbuchen(z, von, bis, wh):
    """Ladung, die evcc nicht gesehen hat, vom Haus auf die Wallbox umbuchen. Genommen werden die Verbrauchsspitzen im Zeitraum
    (alles über einer gemeinsamen Höhe, sodass die Summe stimmt), je Viertelstunde zuerst aus dem Netzanteil – das Haus wird zuerst
    aus PV und Speicher versorgt. Jeder Zeitraum nur einmal. Ergebnis: umgebuchte Wh."""
    marke = int(von)
    if marke in z.get("umgebucht", []) or wh <= 0 or bis <= von:
        return 0.0
    H, W, HERKUNFT = FELDER.index("haus"), FELDER.index("wb"), [(FELDER.index("haus" + k), FELDER.index("wb" + k)) for k in ("Netz", "Akku", "Pv")]
    t, l = von - von % 900, []
    while t < bis:
        d = datetime.fromtimestamp(t)
        e = (z["q"].get(d.strftime("%Y-%m-%d")) or [None] * 96)[(d.hour * 60 + d.minute) // 15]
        if e:
            l.append(e)
        t += 900
    if sum(e[H] for e in l) < wh:
        return 0.0
    unten, oben = 0.0, max(e[H] for e in l)
    for _ in range(60):
        mitte = (unten + oben) / 2
        if sum(max(0.0, e[H] - mitte) for e in l) > wh:
            unten = mitte
        else:
            oben = mitte
    for e in l:
        rest = max(0.0, e[H] - oben)
        e[H] -= rest
        e[W] += rest
        for a, b in HERKUNFT:
            x = min(rest, e[a])
            e[a] -= x
            e[b] += x
            rest -= x
    z["umgebucht"] = (z.get("umgebucht") or [])[-50:] + [marke]
    return wh


def wache_umbuchen(z, jetzt):
    """Hat die Wache eine Störung beendet, in der geladen wurde? Dann die fehlende Menge von selbst umbuchen."""
    l = (wache_lesen(jetzt) or {}).get("letzte")
    if l and l["fehl"] >= 100:
        wh = umbuchen(z, l["seit"] / 1000, l["bis"] / 1000, l["fehl"])
        if wh:
            log(f"Nicht erfasste Ladung ({wh / 1000:.1f} kWh) vom Haus auf die Wallbox umgebucht.")


def aufraeumen(z, heute):
    grenze = (heute - timedelta(days=TAGE_LOKAL)).strftime("%Y-%m-%d")
    for tag in [t for t in z["q"] if t < grenze]:
        del z["q"][tag]
    for g in (z.get("zaehler") or {}).values():
        for tag in [t for t in g["q"] if t < grenze]:
            del g["q"][tag]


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


def zaehler_daten(z, alt, grenze, jetzt):
    """Gas und Wasser für das Cockpit: Viertelstunden [Menge, gemessene Sekunden] und Tagessummen. Leer, solange nichts gemessen wurde."""
    vorher, out = ((alt or {}).get("data") or {}).get("zaehler") or {}, {}
    for art, info in ZAEHLER.items():
        g, v = (z.get("zaehler") or {}).get(art), vorher.get(art)
        if not g or not g.get("ok"):
            if v:
                out[art] = v                      # z. B. nach einer Neuinstallation: alte Tage behalten
            continue
        rund = lambda e: None if e is None else [round(e[0], info["stellen"]), int(round(e[1]))]
        tage = dict((v or {}).get("tage") or {})
        for t, r in g["q"].items():
            tage[t] = rund([sum(e[i] for e in r if e) for i in (0, 1)])
        frisch = [x for x in g.get("fen", []) if x[0] > jetzt - FENSTER]
        out[art] = {"e": info["e"], "ok": g["ok"], "m10": round(sum(x[1] for x in frisch), info["stellen"]),
                    "q": {t: [rund(e) for e in r] for t, r in g["q"].items() if t >= grenze}, "tage": tage}
    return out


def wache_lesen(jetzt):
    """Stand der Wallbox-Wache fürs Cockpit: laufende oder zuletzt beendete Störung, Zeiten in ms. None = Wache läuft nicht."""
    try:
        w = json.loads(WACHE.read_text(encoding="utf-8"))
        if jetzt - w["t"] > 1800:
            return None
        ms, out = (lambda t: int(t * 1000)), {"t": int(w["t"] * 1000)}
        for k in ("stoer", "letzte"):
            s = w.get(k)
            if s:
                out[k] = {"seit": ms(s["seit"]), "fehl": int(s.get("fehl", 0)), "neustarts": int(s.get("neustarts", 0))}
                out[k].update({"bis": ms(s["bis"])} if k == "letzte" else {"art": str(s.get("art", "")), "laedt": bool(s.get("laedt"))})
        return out
    except (OSError, ValueError, KeyError, TypeError):
        return None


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
    data["version"] = VERSION
    zd = zaehler_daten(z, alt, grenze, jetzt)
    if zd:
        data["zaehler"] = zd
    wa = wache_lesen(jetzt)
    if wa:
        data["wallbox"] = wa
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
    ap.add_argument("--board", metavar="ADRESSE")
    ap.add_argument("--ladung", nargs=3, metavar=("VON", "BIS", "KWH"))
    a = ap.parse_args()
    if a.board:
        try:
            w = board_lesen(a.board, dauer=6)
        except OSError as e:
            print(f"  Board unter {a.board} nicht erreichbar ({e}).")
            return 1
        for name, text in sorted({(e["name"], e["text"]) for e in w.values()}):
            print(f"  {name}: {text}")
        if not w:
            print("  Keine Messwerte gefunden.")
        return 0 if w else 1
    if a.ladung:
        try:
            von, bis = (datetime.strptime(x, "%Y-%m-%d %H:%M").timestamp() for x in a.ladung[:2])
            wh = float(a.ladung[2].replace(",", ".")) * 1000
        except ValueError:
            print('  Bitte so angeben: --ladung "2027-01-05 22:00" "2027-01-06 01:30" 26,5')
            return 1
        z = zustand_laden()
        fertig = umbuchen(z, von, bis, wh)
        if fertig:
            z["gesendet"] = 0                      # gleich nach dem Start übertragen
            zustand_speichern(z)
        print(f"  {fertig / 1000:.2f} kWh vom Haus auf die Wallbox umgebucht." if fertig else
              "  Nichts geändert: schon umgebucht oder im Zeitraum wurde weniger verbraucht.")
        return 0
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
        for art, k in zaehler_konfig().items():
            try:
                e = board_lesen(k["adresse"], [kennung(k["name"])]).get(kennung(k["name"]))
                print(f"  {art.capitalize()}: " + (f"{k['name']} = {e['text']}" if e else f"Messwert „{k['name']}“ nicht gefunden"))
            except OSError as e:
                print(f"  {art.capitalize()}: Board nicht erreichbar ({e})")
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
    fehler_evcc, konfig = 0, zaehler_konfig()
    while LAUF:
        jetzt = time.time()
        try:
            einbuchen(z, evcc_lesen(), jetzt)
            fehler_evcc = 0
        except (urllib.error.URLError, OSError, ValueError) as e:
            fehler_evcc += 1
            if fehler_evcc in (1, 10, 100) or fehler_evcc % 1000 == 0:
                log(f"evcc nicht erreichbar ({e.__class__.__name__}) – Messung fehlt, wird als Lücke gezählt.")
        zaehler_lesen(z, konfig)
        d = datetime.fromtimestamp(jetzt)
        viertel = d.minute % 15 == 0 and d.second < TAKT
        if (viertel and jetzt - z.get("gesendet", 0) > 60) or jetzt - z.get("gesendet", 0) > 20 * 60:
            aufraeumen(z, d)
            wache_umbuchen(z, jetzt)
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
