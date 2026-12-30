#!/usr/bin/env python3
"""Wache für evcc und die Wallbox (go-e): erkennt, dass evcc die Wallbox nicht mehr lesen kann, und startet evcc bei Bedarf neu.

Hintergrund: evcc prüft offenbar nur beim Start, welche Schnittstelle die Wallbox hat. Ist sie da gerade nicht erreichbar (Stromausfall,
Router-Neustart), fragt evcc danach dauerhaft die alte Adresse ab, bekommt „404“ und erfasst keine Ladung mehr – bis zum nächsten Neustart.

Läuft alle 5 Minuten als root (cockpit-wache.timer), liest das Protokoll von evcc und fragt die Wallbox (nur lesen).
Neustart von evcc nur, wenn der Fehler rund 10 Minuten anhält, die Wallbox selbst antwortet und gerade nicht lädt;
höchstens einmal je Stunde und dreimal je Störung. Ergebnis in stand.json – cockpit_energie.py nimmt es ins Cockpit mit.

Aufruf:  evcc_wache.py          ein Durchgang (so startet ihn der Timer)
         evcc_wache.py --test   nur anzeigen, nichts speichern oder neu starten
Nur Python-Standardbibliothek.
"""
import ipaddress, json, os, re, subprocess, sys, time, urllib.request
from pathlib import Path

STAND = Path(os.environ.get("COCKPIT_WACHE_DIR", "/var/lib/cockpit-wache")) / "stand.json"
BLICK = 240          # so viele Sekunden Protokoll ansehen
FRISCH = 100         # der letzte Fehler darf höchstens so alt sein (evcc misst alle 30 s)
GEDULD = 540         # so lange muss die Störung schon bestehen (zwei Durchgänge, rund 10 Min.)
ABSTAND = 3600       # Mindestabstand zwischen zwei Neustarts
HOECHSTENS = 3       # Neustarts je Störung, danach nur noch Warnung
MUSTER = re.compile(r"charger status: .*?https?://([0-9.]+)[:/]")


def log(text):
    print(text, flush=True)


def fehler_lesen(jetzt):
    """Letzte Meldung „charger status“ des laufenden evcc: (Zeit, Adresse der Wallbox) oder None."""
    ruf = lambda *a: subprocess.run(a, capture_output=True, text=True, timeout=30, check=True).stdout
    lauf = ruf("systemctl", "show", "-p", "InvocationID", "--value", "evcc").strip()
    if not re.fullmatch(r"[0-9a-f]{32}", lauf):
        return None                     # evcc läuft nicht
    letzte = None
    for zeile in ruf("journalctl", "-q", "--no-pager", "-o", "short-unix", f"--since=@{int(jetzt - BLICK)}", f"_SYSTEMD_INVOCATION_ID={lauf}").splitlines():
        m = MUSTER.search(zeile)
        if m:
            try:
                letzte = (float(zeile.split(" ", 1)[0]), m.group(1))
            except ValueError:
                pass
    return letzte


def wallbox_lesen(adresse):
    """{laedt, eto} direkt von der Wallbox oder None. Nur Adressen im Heimnetz."""
    try:
        if not ipaddress.ip_address(adresse).is_private:
            return None
        with urllib.request.urlopen(f"http://{adresse}/api/status?filter=car,eto", timeout=8) as a:
            j = json.loads(a.read(4096).decode("utf-8"))
        return {"laedt": j.get("car") == 2, "eto": float(j["eto"])}
    except (OSError, ValueError, KeyError, TypeError):
        return None


def schritt(z, fehler, box, jetzt):
    """Entscheidung ohne Nebenwirkung. z = gespeicherter Stand. Ergebnis (neuer Stand, evcc neu starten?).
    stoer: {seit, art: evcc|netz, eto0?, fehl (Wh, von evcc nicht erfasst), neustarts, laedt}; letzte: beendete Störung."""
    z = {k: v for k, v in z.items() if k in ("stoer", "letzte", "neustart")}
    z["t"] = jetzt
    s = z.get("stoer")
    if not fehler or jetzt - fehler[0] > FRISCH:
        if s:
            z["letzte"] = {"seit": s["seit"], "bis": jetzt, "fehl": s.get("fehl", 0), "neustarts": s.get("neustarts", 0)}
            del z["stoer"]
        return z, False
    s = dict(s) if s else {"seit": jetzt, "fehl": 0, "neustarts": 0}
    s["art"], s["laedt"] = ("evcc" if box else "netz"), bool(box and box["laedt"])
    if box:
        s.setdefault("eto0", box["eto"])
        s["fehl"] = max(0, round(box["eto"] - s["eto0"]))
    neu = bool(box) and not box["laedt"] and jetzt - max(s["seit"], z.get("neustart") or 0) >= GEDULD \
        and jetzt - (z.get("neustart") or 0) >= ABSTAND and s["neustarts"] < HOECHSTENS
    if neu:
        s["neustarts"] += 1
        z["neustart"] = jetzt
    z["stoer"] = s
    return z, neu


def main():
    jetzt = time.time()
    try:
        fehler = fehler_lesen(jetzt)
    except (OSError, subprocess.SubprocessError) as e:
        log("Protokoll von evcc nicht lesbar: " + e.__class__.__name__)
        return 1
    box = wallbox_lesen(fehler[1]) if fehler else None
    if "--test" in sys.argv:
        print("  Wallbox: " + ("evcc liest sie ohne Fehler" if not fehler else "evcc meldet Fehler, die Wallbox " + ("antwortet aber" if box else "antwortet auch nicht")))
        return 0
    try:
        z = json.loads(STAND.read_text(encoding="utf-8"))
        z = z if isinstance(z, dict) else {}
    except (OSError, ValueError):
        z = {}
    war = bool(z.get("stoer"))
    z, neu = schritt(z, fehler, box, jetzt)
    tmp = STAND.with_suffix(".neu")
    tmp.write_text(json.dumps(z), encoding="utf-8")
    tmp.chmod(0o644)
    tmp.replace(STAND)
    if bool(z.get("stoer")) != war:
        log("evcc kann die Wallbox nicht lesen." if not war else "evcc liest die Wallbox wieder.")
    if neu:
        log("Starte evcc neu.")
        subprocess.run(["systemctl", "restart", "evcc"], timeout=120, check=False)
    return 0


if __name__ == "__main__":
    sys.exit(main())
