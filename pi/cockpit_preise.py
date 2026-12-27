"""
Cockpit · Preisregeln und Übertragung nach Smoobu (wird von cockpit_smoobu.py benutzt)

Rechnet dieselben Preise wie ferienwohnung/preise.js – tests/preise.test.js vergleicht beide Nacht für Nacht.
Geschrieben wird nur, wenn im Cockpit eingeschaltet (regeln.auto.modus):
  aus      nichts ändern (Vorgabe)
  test     nur die eine gewählte Nacht (regeln.auto.nacht)
  an       alle freien Nächte
  zurueck  alle vom Cockpit gesetzten Preise wieder auf den Grundpreis

Schutzgrenzen: nur freie Nächte ab heute, nie unter dem Mindestpreis, nie über dem doppelten Grundpreis,
von Hand geänderte Preise bleiben unberührt, nach dem Schreiben wird zurückgelesen und verglichen.
"""
import json
import math
import os
from datetime import date, timedelta

VERSION = "3.3"
STD = {"min": None, "minWe": None, "max": None, "wt": [[28, 10], [14, 15], [7, 20]], "we": [[14, 10], [7, 15]], "ft": 15, "gw": 15, "sf": 10, "termine": [], "grundNeu": 0}
FERN, GEFRAGT = 28, 0.75
# Schulferien Bayern wie in ferienwohnung/preise.js (SF)
SF = [("Weihnachtsferien", "2026-12-24", "2027-01-08"), ("Frühjahrsferien", "2027-02-08", "2027-02-12"), ("Osterferien", "2027-03-22", "2027-04-02"),
      ("Pfingstferien", "2027-05-18", "2027-05-28"), ("Sommerferien", "2027-08-02", "2027-09-13"), ("Herbstferien", "2027-11-02", "2027-11-05"),
      ("Weihnachtsferien", "2027-12-24", "2028-01-07"), ("Frühjahrsferien", "2028-02-28", "2028-03-03"), ("Osterferien", "2028-04-10", "2028-04-21"),
      ("Pfingstferien", "2028-06-06", "2028-06-16"), ("Sommerferien", "2028-07-31", "2028-09-11"), ("Herbstferien", "2028-10-30", "2028-11-03")]
PROTOKOLL_MAX = 300


def plus(s, n):
    return (date.fromisoformat(s) + timedelta(days=n)).isoformat()


def abstand(a, b):
    return (date.fromisoformat(b) - date.fromisoformat(a)).days


def ostern(y):
    a, b, c = y % 19, y // 100, y % 100
    d, e, f = b // 4, b % 4, (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = c // 4, c % 4
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l) // 451
    n = h + l - 7 * m + 114
    return date(y, n // 31, n % 31 + 1).isoformat()


_ft = {}


def feiertag(s):
    y = int(s[:4])
    if y not in _ft:
        o = ostern(y)
        f = {f"{y}-{t}": n for t, n in (("01-01", "Neujahr"), ("01-06", "Dreikönig"), ("05-01", "1. Mai"), ("10-03", "Tag der Einheit"), ("11-01", "Allerheiligen"),
                                        ("12-24", "Weihnachten"), ("12-25", "Weihnachten"), ("12-26", "Weihnachten"), ("12-31", "Silvester"))}
        f.update({plus(o, n): t for n, t in ((-2, "Ostern"), (0, "Ostern"), (1, "Ostern"), (39, "Christi Himmelfahrt"), (49, "Pfingsten"), (50, "Pfingsten"), (60, "Fronleichnam"))})
        _ft[y] = f
    return _ft[y].get(s)


def wtag(s):
    return date.fromisoformat(s).weekday()


def frei(s):
    w = wtag(s)
    return w >= 5 or bool(feiertag(s)) or (w == 4 and bool(feiertag(plus(s, -1)))) or (w == 0 and bool(feiertag(plus(s, 1))))


def block(a, b):
    while frei(plus(a, -1)):
        a = plus(a, -1)
    while frei(plus(b, 1)):
        b = plus(b, 1)
    return a, b


def langes_we(s):
    m = plus(s, 1)
    if not frei(m):
        return None
    a, b = block(m, m)
    if abstand(a, b) < 2:
        return None
    while a <= b:
        if feiertag(a):
            return feiertag(a)
        a = plus(a, 1)
    return None


_sf = []


def ferien(s):
    if not _sf:
        _sf.extend((n,) + block(a, b) for n, a, b in SF)
    m = plus(s, 1)
    return next((n for n, a, b in _sf if a <= m <= b), None)


def wochenende(s):
    return wtag(s) in (4, 5)


def belegung(buchungen):
    o = set()
    for b in buchungen:
        if b.get("cancelled") or b.get("blocked"):
            continue
        s, i = b["arr"], 0
        while s < b["dep"] and i < 400:
            o.add(s)
            s, i = plus(s, 1), i + 1
    return o


def gefragt(belegt, heute):
    o = {}
    for i in range(1, 731):
        s = plus(heute, -i)
        if wochenende(s):
            x = o.setdefault(int(s[5:7]), [0, 0])
            x[0] += 1
            x[1] += s in belegt
    return {m: b / n >= GEFRAGT for m, (n, b) in o.items()}


def mindest(r, s):
    """Mindestpreis der Nacht: Fr und Sa eigener Wert, sonst der allgemeine (So bis Do)"""
    return r["minWe"] if wochenende(s) and r["minWe"] else r["min"]


def stufe(stufen, tage):
    o = None
    for x in stufen or []:
        if x[1] > 0 and tage <= x[0] and (o is None or x[0] < o[0]):
            o = x
    return o


def soll(s, g, r, heute, gm):
    """(Zielpreis, Grund) einer Nacht aus dem Grundpreis g"""
    tage, lw = abstand(heute, s), langes_we(s)
    z = stufe(r["we"] if wochenende(s) or lw else r["wt"], tage)
    pz, gr = 0, "Grundpreis"
    if z:
        pz, gr = -z[1], f"noch frei, höchstens {zahlt(z[0])} Tage vorher"
    elif tage > FERN:
        te = next((x for x in r["termine"] or [] if x["von"] <= s <= x["bis"]), None)
        if te and te.get("pz"):
            pz, gr = te["pz"], te.get("name") or "Termin"
        else:
            fe = ferien(s)
            if lw and r["ft"] > pz:
                pz, gr = r["ft"], lw
            if wochenende(s) and r["gw"] > pz and gm.get(int(s[5:7])):
                pz, gr = r["gw"], "gefragtes Wochenende"
            if fe and r["sf"] > pz:
                pz, gr = r["sf"], fe
    ziel = math.floor(g * (1 + pz / 100) + 0.5)
    if pz > 0 and r["max"]:
        ziel = max(g, min(ziel, r["max"]))
    mi = mindest(r, s)
    if mi and ziel < mi:
        ziel, gr = mi, gr + ", bis Mindestpreis"
    return ziel, gr


def zahlt(x):
    return int(x) if float(x).is_integer() else x


def regeln(roh):
    """Regeln aus dem Daten-Repo, streng geprüft: Unsinn schaltet die Übertragung ab statt falsche Preise zu setzen."""
    r = {k: (roh or {}).get(k, v) for k, v in STD.items()}
    ist = lambda x: isinstance(x, (int, float)) and not isinstance(x, bool)
    ok = all(ist(r[k]) and 0 <= r[k] <= 100 for k in ("ft", "gw", "sf")) and all(r[k] is None or (ist(r[k]) and r[k] > 0) for k in ("min", "minWe", "max"))
    ok = ok and all(isinstance(r[k], list) and all(isinstance(x, list) and len(x) == 2 and ist(x[0]) and ist(x[1]) and 0 <= x[1] <= 90 for x in r[k]) for k in ("wt", "we"))
    ok = ok and all(isinstance(t, dict) and len(str(t.get("von"))) == 10 and len(str(t.get("bis"))) == 10 and ist(t.get("pz")) and 0 <= t["pz"] <= 100 for t in r["termine"] or [])
    return r if ok else None


# ---------------------------------------------------------------- Übertragung
def planen(tage, alt, modus, nacht, r, belegt, heute, gemerkt):
    """tage: {Datum: [Preis, Mindestnächte, verfügbar, Grundpreis]}, alt: {"gesetzt": {Datum: Preis}, "hand": {Datum: Preis}}.
    gemerkt: zuletzt gesendete Preise (lokal auf dem Pi), falls das Speichern im Repo damals nicht klappte.
    Liefert (Änderungen [(Datum, alt, neu, Grund)], gesetzt, hand)."""
    gesetzt, hand, plan = {}, {}, []
    for s, p in list((alt.get("gesetzt") or {}).items()):
        if s >= heute and s in tage:
            gesetzt[s] = p
    for s, p in (gemerkt or {}).items():
        if s >= heute and s in tage and tage[s][0] == p and s not in (alt.get("hand") or {}):
            gesetzt[s] = p
    gm = gefragt(belegt, heute) if modus in ("an", "test") else {}
    for s in sorted(tage):
        p, _, verf, g = tage[s]
        if s < heute or p is None or g is None:
            continue
        if s in (alt.get("hand") or {}) or (p != gesetzt[s] if s in gesetzt else p != g):
            hand[s] = p                       # seit dem ersten Lesen bzw. seit unserem letzten Setzen von jemand anderem geändert
            gesetzt.pop(s, None)
            continue
        if gesetzt.get(s) == g:                 # steht wieder auf dem Grundpreis, also nicht mehr „vom Cockpit gesetzt“
            gesetzt.pop(s)
        if not verf or s in belegt:
            continue
        if modus == "zurueck":
            if s in gesetzt and p != g:
                plan.append((s, p, g, "zurück zum Grundpreis"))
        elif modus == "an" or (modus == "test" and s == nacht):
            z, gr = soll(s, g, r, heute, gm)
            if z != p and z >= mindest(r, s) and z <= max(2 * g, mindest(r, s)):
                plan.append((s, p, z, gr))
    return plan, gesetzt, hand


def uebertragen(smoobu, lesen, wid, tage, plan):
    """Sendet die Änderungen und liest zurück. Liefert (bestätigt, Fehlertext, frisch gelesene Nächte)."""
    gruppen = {}
    for s, _, neu, _ in plan:
        gruppen.setdefault((neu, tage[s][1]), []).append(s)
    ops = []
    for (preis, mindest), daten in gruppen.items():
        op = {"dates": daten, "daily_price": preis}
        if mindest:
            op["min_length_of_stay"] = mindest       # unverändert mitschicken, damit der Mindestaufenthalt erhalten bleibt
        ops.append(op)
    a = smoobu("/api/rates", {"apartments": [int(wid) if str(wid).isdigit() else wid], "operations": ops})
    if not a.get("success"):
        return [], "Smoobu hat die Preise nicht angenommen.", None
    frisch = lesen()
    gut = [x for x in plan if (frisch.get(x[0]) or [None])[0] == x[2]]
    fehler = ""
    if len(gut) < len(plan):
        fehler = f"{len(plan) - len(gut)} von {len(plan)} Preisen stehen in Smoobu anders als gesendet."
    if any((frisch.get(x[0]) or [None, None])[1] != tage[x[0]][1] for x in plan):
        fehler = (fehler + " " if fehler else "") + "Der Mindestaufenthalt hat sich dabei verändert – bitte in Smoobu prüfen."
    return gut, fehler, frisch


def merken(datei, werte):
    """Gesendete Preise zuerst lokal festhalten: So erkennt der nächste Lauf sie wieder, auch wenn danach etwas schiefgeht."""
    with open(os.open(datei, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
        json.dump(werte, f)


def gemerkte(datei):
    try:
        with open(datei, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}
