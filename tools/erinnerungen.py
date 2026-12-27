#!/usr/bin/env python3
"""
erinnerungen.py - Wochenvorschau und Monatsbericht aus den Cockpit-Daten.

Liest die JSON-Dateien des privaten Daten-Repos (vertraege, haus, ferienwohnung, dokumente,
finanzen, einkaeufe) und gibt einen kurzen deutschen Text aus, z. B. fuer eine Push-Nachricht.
Rechnet wie das Cockpit (vertraege/logic.js, finanzen/logic.js). Enthaelt selbst keine persoenlichen Daten.

Aufruf:
  python3 erinnerungen.py woche <ordner-mit-json> [--heute JJJJ-MM-TT]
  python3 erinnerungen.py monat <ordner-mit-json> [--heute JJJJ-MM-TT]   (Bericht fuer den Vormonat)
"""

import calendar
import json
import re
import sys
from datetime import date, timedelta
from pathlib import Path

HIER = Path(__file__).resolve().parent
MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"]
WT = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"]


def lade(ordner, name):
    try:
        return json.loads((Path(ordner) / f"{name}.json").read_text("utf-8")).get("data")
    except (OSError, ValueError):
        return None


# ----------------------------------------------------------------------------- Datum
def dt(s):
    return date.fromisoformat(str(s)[:10])


def letzter(y, m):
    return calendar.monthrange(y, m)[1]


def plus_m(s, n):
    """Monate addieren; ein Monatsletzter bleibt Monatsletzter (wie im Cockpit)."""
    d = dt(s)
    ende = d.day == letzter(d.year, d.month)
    m0 = d.month - 1 + n
    y, m = d.year + m0 // 12, m0 % 12 + 1
    lz = letzter(y, m)
    return date(y, m, lz if ende else min(d.day, lz)).isoformat()


def plus_t(s, n):
    return (dt(s) + timedelta(days=n)).isoformat()


def minus_frist(s, f, e):
    f = int(f or 0)
    if not f:
        return s
    return plus_t(s, -f) if e == "T" else plus_t(s, -7 * f) if e == "W" else plus_m(s, -f)


def plus_frist(s, f, e):
    f = int(f or 0)
    if not f:
        return s
    return plus_t(s, f) if e == "T" else plus_t(s, 7 * f) if e == "W" else plus_m(s, f)


def tage(a, b):
    return (dt(b) - dt(a)).days


def de(s):
    return f"{s[8:10]}.{s[5:7]}.{s[:4]}"


def de_kurz(s):
    d = dt(s)
    return f"{WT[d.weekday()]} {d.day:02d}.{d.month:02d}."


def wann(n):
    if n < 0:
        return "seit gestern" if n == -1 else f"seit {-n} Tagen"
    return "heute" if n == 0 else "morgen" if n == 1 else f"in {n} Tagen"


def eur(v, nk=0):
    s = f"{abs(v):,.{nk}f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return ("−" if v < 0 else "") + s + " €"


# ----------------------------------------------------------------------------- Verträge & Fristen
RHYTHMUS = {1: "monatlich", 2: "alle 2 Monate", 3: "vierteljährlich", 6: "halbjährlich", 12: "jährlich", 24: "alle 2 Jahre"}


def aktiv(o):
    return [x for x in (o or {}).values() if isinstance(x, dict) and not x.get("del")]


def termin(v, t):
    if v.get("vorlage") == "nk":
        return None  # nicht kuendbar (Steuer, Gebuehr) - keine Erinnerung
    if v.get("status") in ("gekuendigt", "beendet") or v.get("jederzeit") or not v.get("bis"):
        return None
    E, verl, f, e, i = v["bis"], int(v.get("verl") or 0), v.get("frist"), v.get("einh") or "M", 0
    while minus_frist(E, f, e) < t and i < 600:
        if verl > 0:
            E = plus_m(E, verl)
            i += 1
        else:
            return None  # jederzeit kuendbar - keine Frist
    kb = minus_frist(E, f, e)
    if i > 0 and verl <= 1:
        return None  # Mindestlaufzeit vorbei, verlaengert sich monatlich - praktisch jederzeit kuendbar
    return {"ende": E, "bis": kb, "tage": tage(t, kb)}


def naechste(f):
    if not f.get("datum"):
        return None
    D, w, i = f["datum"], int(f.get("wdh") or 0), 0
    mo = f.get("monate") if isinstance(f.get("monate"), list) and f.get("monate") else None  # z. B. nur Heizperiode
    if not w:
        return None if f.get("erledigt") else D
    while i < 2000 and ((f.get("erledigt") and D <= f["erledigt"]) or (mo and int(D[5:7]) not in mo)):
        D = plus_m(D, w)
        i += 1
    return D


def auto_fristen(haus, t):
    out, jetzt = [], int(t[:4])
    for b in (haus or {}).get("belegung") or []:
        if not isinstance(b, dict) or b.get("art") != "miete" or b.get("del"):
            continue
        for y in (jetzt - 1, jetzt):
            von, bis = b.get("von") or "0000", b.get("bis") or "9999"
            if von > f"{y}-12-31" or bis < f"{y}-01-01" or (y == jetzt and bis >= t):
                continue
            out.append({"id": f"nka:{y}:{b.get('id')}", "titel": f"Nebenkostenabrechnung {y} an {b.get('name') or 'Mieter'}",
                        "datum": f"{y + 1}-12-31", "vorlauf": 60})
    # Heizung: Sommer- und Winterbetrieb (wie vertraege/logic.js), mehr als 3 Wochen vorbei -> nicht mehr melden
    if hat_heizung(haus):
        for art, md, titel in (("sommer", "05-15", "Heizung auf Sommerbetrieb (nur Warmwasser) – Thermostate ganz auf"),
                               ("winter", "09-25", "Heizung auf Winterbetrieb – Thermostate wieder auf Normalstellung")):
            D = f"{jetzt}-{md}"
            if tage(D, t) <= 21:
                out.append({"id": f"heiz-{art}:{jetzt}", "titel": titel, "datum": D, "vorlauf": 7})
    return out


def hat_heizung(haus):
    hk = ((haus or {}).get("technik") or {}).get("heizkreise") or []
    return any(isinstance(h, dict) and not h.get("del") for h in hk)


def heiz_kreis(haus):
    if not hat_heizung(haus):
        return None
    for h in haus["technik"]["heizkreise"]:
        if isinstance(h, dict) and not h.get("del") and re.search(r"ferien|fewo", f"{h.get('name') or ''} {h.get('hinweis') or ''}", re.I):
            return h.get("id") or "HK1"
    return None


def heiz_saison(d):
    md = str(d)[5:10]
    return md >= "09-25" or md < "05-15"


def heiz_hinweise(fw, haus, t, von=0, bis=6):
    """Heizung der Ferienwohnung nach Belegung (wie VERTR.heizHinweise): mind. 2 freie Naechte -> absenken / am Vortag hochstellen."""
    hk = heiz_kreis(haus)
    if not hk:
        return []
    bs = [b for b in buchungen(fw) if b["dep"] > b["arr"]]

    def belegt(d):
        return any(b["arr"] <= d < b["dep"] for b in bs)

    out = []
    for b in bs:
        n = tage(t, b["dep"])
        if von <= n <= bis and heiz_saison(b["dep"]) and not belegt(b["dep"]) and not belegt(plus_t(b["dep"], 1)):
            nx = min((x["arr"] for x in bs if x["arr"] >= b["dep"]), default=None)
            out.append({"datum": b["dep"], "titel": f"{hk} absenken – Ferienwohnung leer " + (f"bis {de_kurz(nx)}" if nx else "(keine weitere Buchung)")})
        D = plus_t(b["arr"], -1)
        m = tage(t, D)
        if von <= m <= bis and heiz_saison(b["arr"]) and not belegt(D) and not belegt(plus_t(b["arr"], -2)):
            out.append({"datum": D, "titel": f"{hk} wieder aufs Zeitprogramm – Anreise {de_kurz(b['arr'])}"})
    return sorted(out, key=lambda e: e["datum"])


def preis_relevant(v):
    return bool(v and not v.get("del") and v.get("fixKey") and v.get("status") not in ("gekuendigt", "beendet") and v.get("vorlage") != "nk"
                and (v.get("gruppe") in ("Strom & Gas", "Telefon & Internet", "Versicherung") or v.get("vorlage") in ("vers", "kfz", "telko")))


def termine(vt, haus, t, kfz=None):
    vt = vt or {}
    out = []
    for v in aktiv(vt.get("vertraege")):
        r = termin(v, t)
        if not r:
            continue
        ok = bool(v.get("behalten")) and v["behalten"] >= r["bis"]
        out.append({"typ": "kuendigung", "titel": f"Kündigen bis: {v.get('name') or 'Vertrag'}", "datum": r["bis"], "tage": r["tage"],
                    "info": f"zum {de(r['ende'])}", "faellig": v.get("erinnern") is not False and not ok and r["tage"] <= int(v.get("vorlauf") or 30),
                    "erledigt": ok})
    for f in aktiv(vt.get("fristen")):
        D = naechste(f)
        if not D:
            continue
        n = tage(t, D)
        vorlauf = 14 if f.get("vorlauf") is None else int(f["vorlauf"])
        out.append({"typ": "frist", "titel": f.get("titel") or "Frist", "datum": D, "tage": n, "faellig": n <= vorlauf,
                    "info": RHYTHMUS.get(int(f.get("wdh") or 0), "")})
    erl = vt.get("auto") or {}
    # Preiserhoehung -> Sonderkuendigungsrecht pruefen (festgehalten vom Cockpit in vertraege.preis)
    for vid, p in (vt.get("preis") or {}).items():
        v = (vt.get("vertraege") or {}).get(vid)
        if not isinstance(p, dict) or not p.get("d") or not preis_relevant(v):
            continue
        if (erl.get(f"pe:{vid}:{p['d']}") or {}).get("erledigt") or tage(p["d"], t) > 90:
            continue
        D = plus_t(p["d"], 14)
        if p.get("t"):
            from datetime import datetime
            D = max(D, plus_t(datetime.fromtimestamp(p["t"] / 1000).date().isoformat(), 7))
        out.append({"typ": "preis", "titel": f"Teurer: {v.get('name') or 'Vertrag'} – Sonderkündigung prüfen", "datum": D, "tage": tage(t, D),
                    "faellig": True, "info": f"{eur(p.get('von') or 0, 2)} → {eur(p.get('auf') or 0, 2)} seit {de(p['d'])}"})
    for a in auto_fristen(haus, t):
        if (erl.get(a["id"]) or {}).get("erledigt"):
            continue
        n = tage(t, a["datum"])
        out.append({"typ": "auto", "titel": a["titel"], "datum": a["datum"], "tage": n, "faellig": n <= a["vorlauf"], "info": ""})
    out.extend(kfz_termine(kfz, t))
    return sorted(out, key=lambda e: e["datum"])


# ----------------------------------------------------------------------------- Fahrzeug-Termine (wie auto/logic.js)
KFZ_NAMEN = {"corsa": "Corsa-e", "volvo": "Volvo V40", "megane": "Megane"}
KFZ_ARTEN = {"hu": ("HU / TÜV", 30), "reifen_w": ("Reifenwechsel auf Winterreifen", 14), "reifen_s": ("Reifenwechsel auf Sommerreifen", 14),
             "insp": ("Inspektion", 21), "oel": ("Ölwechsel", 21), "frei": ("Eigener Termin", 14)}
KM_VORLAUF = 1000


def km_aktuell(a, fz):
    c = a.get(fz) or {}
    m = c.get("startOdo") or 0
    for e in c.get("entries") or []:
        if (e.get("odo") or 0) > m:
            m = e["odo"]
    s = (a.get("stamm") or {}).get(fz) or {}
    try:
        if s.get("km") and float(s["km"]) > m:
            m = float(s["km"])
    except (TypeError, ValueError):
        pass
    return m or None


def kfz_termine(a, t):
    """HU, Reifen, Inspektion/Ölwechsel: fällig im Vorlauf vor dem Datum oder ab 1.000 km vor dem km-Intervall."""
    out = []
    if not isinstance(a, dict):
        return out
    for v in aktiv(a.get("termine")):
        fz = v.get("fz")
        if v.get("aus") or fz not in KFZ_NAMEN or ((a.get("stamm") or {}).get(fz) or {}).get("weg"):
            continue
        name, vl0 = KFZ_ARTEN.get(v.get("art"), (v.get("art") or "Termin", 14))
        if v.get("art") == "frei" and v.get("name"):
            name = v["name"]
        kr = None
        if v.get("kmInt") and v.get("kmLetzt") is not None:
            ka = km_aktuell(a, fz)
            if ka is not None:
                kr = float(v["kmLetzt"]) + float(v["kmInt"]) - ka
        n = tage(t, v["datum"]) if v.get("datum") else None
        vl = vl0 if v.get("vorlauf") in (None, "") else int(v["vorlauf"])
        km_f = kr is not None and kr <= KM_VORLAUF
        dat_f = n is not None and n <= vl
        if n is None and not km_f:
            continue
        info = [f"zuletzt {de(v['letzteAm'])}" if v.get("letzteAm") else ""]
        if kr is not None:
            info.append(f"noch {round(kr):,} km".replace(",", ".") if kr >= 0 else f"{round(-kr):,} km drüber".replace(",", "."))
        datum = v["datum"] if (dat_f or not km_f) and v.get("datum") else t
        out.append({"typ": "kfz", "titel": f"{KFZ_NAMEN[fz]}: {name}", "datum": datum, "tage": 0 if n is None or (not dat_f and km_f) else n,
                    "faellig": dat_f or km_f, "info": " · ".join(x for x in info if x)})
    return out


# ----------------------------------------------------------------------------- Finanzen-Kategorien (wie finanzen/logic.js)
UNKAT = "Unkategorisiert"
GENERIC = re.compile(r"^(lastschrift|überweisung|ueberweisung|gutschrift|dauerauftrag|dauerauftrag/terminueberweisung|kartenzahlung|abbuchung|einzahlung|auszahlung|entgelt|zinsen|debit transfer|credit transfer|presentment|direct debit|mastercard payment|income|outgoing transfer|incoming transfer|gutschrift/dauerauftrag)$")
_re_cache = {}


def standard_regeln():
    """DEFAULT_RULES aus finanzen/logic.js lesen (falls in den Daten keine eigenen Regeln stehen)."""
    try:
        js = (HIER.parent / "finanzen" / "logic.js").read_text("utf-8")
        block = re.search(r"var DEFAULT_RULES=(\[.*?\n\]);", js, re.S).group(1)
        block = re.sub(r"([{,])\s*(name|words|onlyIn|onlyOut|neutral)\s*:", r'\1"\2":', block)
        return json.loads(block)
    except (OSError, AttributeError, ValueError):
        return []


def kw_re(k):
    k = str(k or "").strip().lower()
    if not k:
        return None
    if k in _re_cache:
        return _re_cache[k]
    pre, suf, core = k.startswith("*"), k.endswith("*"), k.strip("*")
    if not core:
        return None
    r = re.compile(("" if pre else r"(?<![^\W_])") + re.escape(core) + ("" if suf else r"(?![^\W_])"))
    _re_cache[k] = r
    return r


def partner_key(p):
    return re.sub(r"\s+", " ", str(p or "").lower()).strip()


def kompakt(s):
    return re.sub(r"\s+", "", str(s or "").lower())


def kategorie(t, regeln, pmap, tmap, zmap=None):
    if t.get("cat"):
        return t["cat"]
    if zmap and t.get("z"):  # Regeln aus dem Verwendungszweck (laengstes Stichwort zuerst)
        z = kompakt(t["z"])
        for k, x in sorted(((k, x) for k, x in zmap.items() if isinstance(x, dict) and not x.get("del") and x.get("c") and kompakt(k)),
                           key=lambda kv: -len(kompakt(kv[0]))):
            if kompakt(k) in z:
                return x["c"]
    if t.get("p") and pmap.get(partner_key(t["p"])):
        return pmap[partner_key(t["p"])]
    if not t.get("p") and t.get("t") and tmap.get(partner_key(t["t"])):
        return tmap[partner_key(t["t"])]
    h = f"{t.get('p', '')} {t.get('z', '')} {t.get('t', '')}".lower()
    for r in regeln:
        if r.get("onlyIn") and t["b"] < 0:
            continue
        if r.get("onlyOut") and t["b"] > 0:
            continue
        for w in r.get("words") or []:
            rx = kw_re(w)
            if rx and rx.search(h):
                return r["name"]
    return UNKAT


# ----------------------------------------------------------------------------- Stand je Konto (wie FIN.importStand/importLuecken)
def import_luecken(fin, t):
    from datetime import datetime
    ko = fin.get("konten") or {}
    by_name = {(v or {}).get("name") or k: k for k, v in ko.items()}
    st = {}
    for x in fin.get("tx") or []:
        e = st.setdefault(x["k"], {"tx": "", "imp": ""})
        e["tx"] = max(e["tx"], x["d"])
    for i in fin.get("imports") or []:
        k = by_name.get(i.get("konto")) or (i.get("konto") if i.get("konto") in ko else None)
        if not k or not i.get("ts"):
            continue
        e = st.setdefault(k, {"tx": "", "imp": ""})
        e["imp"] = max(e["imp"], datetime.fromtimestamp(i["ts"] / 1000).date().isoformat())
    if not st:
        return []
    for k, e in st.items():
        e["k"], e["name"], e["ber"] = k, (ko.get(k) or {}).get("name") or k, (ko.get(k) or {}).get("bereich") or "privat"
        e["stand"] = max(e["tx"], e["imp"])
    neu = max(e["stand"] for e in st.values())
    out = [e for e in st.values() if e["tx"] and tage(e["tx"], t) <= 180 and tage(e["stand"], neu) > 7 and tage(e["stand"], t) > 14]
    return sorted(out, key=lambda e: (e["ber"] != "geschaeft", e["name"]))


# ----------------------------------------------------------------------------- Bescheinigungen (wie STEUER.erwartet + VERTR.docMatch)
DOC_STOP = set("deutsche deutscher der die das und von fuer gmbh mbh ag kg se co eg ev evang stadt gemeinde bank sparkasse zweigniederlassung "
               "gesellschaft versicherung versicherungen versicherungs krankenversicherung krankenv lebensversicherung service services online".split())
ERWARTET = {"kv": "Beitragsbescheinigung", "riester": "Altersvorsorge-Bescheinigung", "basis": "Bescheinigung Basisrente", "kind": "Jahresbescheinigung Betreuungskosten"}
RE_BES_STRIKT = re.compile(r"(bescheinigung|beitragsnachweis|jahresmeldung|nachweis (ü|ue)ber (die )?(gezahlten )?beitr)", re.I)


def dnorm(s):
    s = str(s or "").lower().replace("ä", "ae").replace("ö", "oe").replace("ü", "ue").replace("ß", "ss")
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def alnum(s):
    return re.sub(r"[^a-z0-9]", "", str(s or "").lower())


def such_begriff(v):
    if v.get("suchwort"):
        return dnorm(v["suchwort"])
    ws = dnorm(v.get("name")).split(" ")
    for j, x in enumerate(ws):
        if len(x) >= 3 and x not in DOC_STOP:
            return (ws[j - 1] + " " if len(x) <= 3 and j > 0 else "") + x
    return ""


def doc_match(v, idx):
    w = such_begriff(v)
    aus = v.get("docAus") or {}
    nrs = [n for n in (alnum(v.get("vnr")), alnum(v.get("kdnr"))) if len(n) >= 5]
    if not w and not nrs:
        return []
    out = []
    for e in idx:
        if not e or aus.get(e.get("id")):
            continue
        k = alnum(f"{e.get('absender') or ''} {e.get('betreff') or ''} {e.get('datei') or ''}")
        refs = [alnum((r or {}).get("wert")) for r in e.get("refs") or [] if isinstance(r, dict)]
        ref_hit = any(len(r) >= 5 and any(r == n or (len(r) >= 7 and r in n) or (len(n) >= 7 and n in r) for n in nrs) for r in refs)
        if any(n in k for n in nrs) or ref_hit or (w and f" {w} " in " " + dnorm(f"{e.get('absender') or ''} {e.get('betreff') or ''}") + " "):
            out.append(e)
    return out


def dtext(e):
    return (str(e.get("betreff") or "") + " " + re.sub(r"^\d{8}_", "", str(e.get("datei") or ""))).replace("_", " ")


def jahre_im_titel(e):
    t = re.sub(r"\.pdf$", "", dtext(e), flags=re.I)
    out = []
    for m in re.finditer(r"(?:^|[^0-9])(20\d\d)(?=[^0-9]|$)", t):
        if int(m.group(1)) not in out:
            out.append(int(m.group(1)))
    return out


def doc_jahr(e, over):
    if over.get(e.get("id")):
        return int(over[e["id"]])
    m = re.match(r"^01_Steuerberater/(\d{4})/", e.get("stb") or "")
    if m:
        return int(m.group(1))
    if e.get("jahr"):
        return int(e["jahr"])
    return int(str(e["datum"])[:4]) if e.get("datum") else None


def passt_zu_jahr(e, y, over):
    if over.get(e.get("id")):
        return True
    js = jahre_im_titel(e)
    return not js or y in js or any(x > y for x in js)


def fehlende_bescheinigungen(y, vt, dok, steuer):
    idx = [e for e in ((dok or {}).get("index") or []) if isinstance(e, dict)]
    steuer = steuer or {}
    over = ((steuer.get("einst") or {}).get("docJahr")) or {}
    man = (((steuer.get("jahre") or {}).get(str(y)) or {}).get("bes")) or {}
    kand, seen = [], set()
    for e in idx:
        im_ordner = e.get("st") and doc_jahr(e, over) == y and passt_zu_jahr(e, y, over)
        genannt = not (over.get(e.get("id")) and int(over[e["id"]]) != y) and RE_BES_STRIKT.search(dtext(e)) and y in jahre_im_titel(e)
        if (im_ordner or genannt) and e.get("id") not in seen:
            seen.add(e.get("id"))
            kand.append(e)
    out = []
    for v in aktiv((vt or {}).get("vertraege")):
        if v.get("steuer") not in ERWARTET:
            continue
        if v.get("status") in ("beendet", "gekuendigt") and v.get("endeAm") and v["endeAm"] < f"{y}-01-01":
            continue
        if man.get(v.get("id")):
            continue
        if not [e for e in doc_match(v, kand) if RE_BES_STRIKT.search(dtext(e))]:
            out.append(v)
    return out


# ----------------------------------------------------------------------------- Ferienwohnung
# ----------------------------------------------------------------------------- Zahlungsueberwachung (vereinfacht wie DOKS.offenePosten)
ZAHL_ART = re.compile(r"rechnung|mahnung|zahlungserinnerung|zahlungsaufforderung|liquidation|honorar|kostennote|gebuehr|beitrag|forderung|bescheid")
ZAHL_NICHT = re.compile(r"gutschrift|erstattung|bescheinigung|angebot|kontoauszug|vertrag")


def offene_posten(dok, fin, zu, t):
    """Faellige Rechnung (mind. 5 Tage) ohne Abbuchung mit gleichem Betrag - nur wenn die Kontoauszuege ueber die Faelligkeit hinaus reichen."""
    tx = (fin or {}).get("tx") or []
    if not tx or not dok:
        return []
    ko = (fin or {}).get("konten") or {}
    bis, von = {}, min(x["d"] for x in tx)
    for x in tx:
        b = (ko.get(x.get("k")) or {}).get("bereich") or "privat"
        bis[b] = max(bis.get(b, ""), x["d"])
    erl = (zu or {}).get("erledigt") or {}
    fest = {k.split("|")[-1] for k, p in ((zu or {}).get("paare") or {}).items() if isinstance(p, dict) and p.get("ok") and not p.get("del")}
    out = []
    for e in dok.get("index") or []:
        if not isinstance(e, dict) or not e.get("faellig") or e.get("zahlart") == "bar" or e.get("kategorie") == "Einkaeufe":
            continue
        art = dnorm(e.get("art"))
        if not ZAHL_ART.search(art) or ZAHL_NICHT.search(art) or ("bescheid" in art and e.get("zahlbetrag") is None):
            continue
        b = e.get("zahlbetrag") if e.get("zahlbetrag") is not None else e.get("betrag")
        try:
            b = float(b)
        except (TypeError, ValueError):
            continue
        x = erl.get(e.get("id")) or {}
        titel = " ".join((str(e.get("absender") or "").replace("_", " ") or str(e.get("betreff") or "Rechnung").replace("_", " ")).split()[:2])
        if x and not x.get("del"):
            # strittig (Widerspruch): erst zur Wiedervorlage wieder melden
            if x.get("art") == "streit" and x.get("wv") and x["wv"] <= t and e.get("id") not in fest:
                out.append({"titel": titel, "faellig": e["faellig"], "betrag": None, "tage": tage(e["faellig"], t), "wv": x["wv"]})
            continue
        if b <= 0 or e.get("id") in fest:
            continue
        n = tage(e["faellig"], t)
        stand = bis.get("geschaeft" if e.get("bereich") == "Geschaeftlich" else "privat")
        if n < 5 or n > 120 or not stand or tage(e["faellig"], stand) < 3 or von > e["faellig"]:
            continue
        a, z = plus_t(e.get("datum") or e["faellig"], -14), plus_t(e["faellig"], 45)
        if any(abs(abs(float(x.get("b") or 0)) - b) <= 0.011 and a <= x["d"] <= z for x in tx):
            continue
        # Rechnungsnummer im Verwendungszweck: Betrag darf um 2 % (mind. 1 EUR) abweichen, Datum egal
        nrs = [alnum((r or {}).get("wert")) for r in e.get("refs") or [] if isinstance(r, dict) and r.get("art") in ("rechnung", "beleg")]
        nrs = [n for n in nrs if len(n) >= 5]
        if nrs and any(abs(abs(float(x.get("b") or 0)) - b) <= max(1.0, 0.02 * abs(float(x.get("b") or 0))) and any(n in alnum(x.get("z")) for n in nrs) for x in tx):
            continue
        # nur der Absender (kurz) - der Betreff kann Persoenliches enthalten (z. B. Behandlungen)
        out.append({"titel": titel, "faellig": e["faellig"], "betrag": b, "tage": n})
    # Wiedervorlage strittiger Vorgaenge nur einmal je Absender
    gesehen, rest = set(), []
    for o in sorted(out, key=lambda o: -o["tage"]):
        if o.get("wv"):
            if o["titel"] in gesehen:
                continue
            gesehen.add(o["titel"])
        rest.append(o)
    return rest


def buchungen(fw):
    return [b for b in ((fw or {}).get("bookings") or {}).values()
            if isinstance(b, dict) and b.get("arr") and b.get("dep") and not b.get("cancelled") and not b.get("blocked")]


def gaeste(b):
    return int(b.get("adults") or 0) + int(b.get("children") or 0)


# ----------------------------------------------------------------------------- Wochenvorschau
def woche(ordner, t):
    vt, haus, fw, dok, fin, steuer, kfz, zu, en = (lade(ordner, n) for n in ("vertraege", "haus", "ferienwohnung", "dokumente", "finanzen", "steuer", "auto", "zuordnung", "energie"))
    ende = plus_t(t, 6)
    kw = dt(t).isocalendar()[1]
    zeilen = [f"📅 Wochenvorschau KW {kw} ({de_kurz(t)} – {de_kurz(ende)})"]

    alle = [e for e in termine(vt, haus, t, kfz) if not e.get("erledigt")]
    jetzt = [e for e in alle if e["faellig"] or e["tage"] <= 7]
    if jetzt:
        zeilen.append("")
        zeilen.append("⏰ Fristen")
        for e in jetzt:
            ic = "✂️" if e["typ"] == "kuendigung" else "🏘️" if e["typ"] == "auto" else "📈" if e["typ"] == "preis" else "🚗" if e["typ"] == "kfz" else "📌"
            zeilen.append(f"{ic} {e['titel']} – {de_kurz(e['datum'])} ({wann(e['tage'])})" + (f", {e['info']}" if e["typ"] in ("kuendigung", "preis") or (e["typ"] == "kfz" and e["info"]) else ""))

    an = sorted((b for b in buchungen(fw) if t <= b["arr"] <= ende), key=lambda b: b["arr"])
    ab = sorted((b for b in buchungen(fw) if t <= b["dep"] <= ende), key=lambda b: b["dep"])
    hz = heiz_hinweise(fw, haus, t, 0, 6)
    if an or ab or hz:
        zeilen.append("")
        zeilen.append("🏡 Ferienwohnung")
        for b in an:
            g = gaeste(b)
            zeilen.append(f"🧳 Anreise {de_kurz(b['arr'])}: " + (f"{g} Gäste, " if g else "") + f"{tage(b['arr'], b['dep'])} Nächte")
        for b in ab:
            zeilen.append(f"🧹 Abreise {de_kurz(b['dep'])} – Reinigung")
        for e in hz:
            zeilen.append(f"🌡️ {de_kurz(e['datum'])}: {e['titel']}")

    sonst = []
    if "02-01" <= t[5:10] <= "05-31":  # Bescheinigungen des Vorjahres
        y = int(t[:4]) - 1
        fehlt = fehlende_bescheinigungen(y, vt, dok, steuer)
        if fehlt:
            namen = ", ".join(" ".join(str(v.get("name") or "Vertrag").split()[:2]) for v in fehlt)
            sonst.append(f"📄 Bescheinigungen {y} fehlen noch: {namen}")
    if dok:
        if dok.get("eingang"):
            n = dok["eingang"]
            sonst.append(f"📥 {n} {'Dokument' if n == 1 else 'Dokumente'} im Eingang (am PC analysieren)")
        n = dok.get("kontoCsv") or 0
        ke = (fin or {}).get("kontoEingang") or {}
        if ke.get("ts") and ke["ts"] >= (dok.get("upd") or 0):  # Finanzen hat den Eingang danach übernommen
            n = ke.get("n") or 0
        elif n and dok.get("upd"):  # ältere Stände: danach automatisch übernommene Dateien abziehen
            n = max(0, n - len({i.get("file") for i in ((fin or {}).get("imports") or []) if i.get("auto") and (i.get("ts") or 0) > dok["upd"]}))
        if n:
            sonst.append(f"🏦 {n} {'Kontoauszug' if n == 1 else 'Kontoauszüge'} im Eingang (Finanzen am PC öffnen)")
        erl = ((en or {}).get("fixed") or {}).get("zfoto") or {}
        zo = sum(1 for x in dok.get("zst") or [] if isinstance(x, dict) and x.get("id") and x["id"] not in erl)
        if zo:
            sonst.append(f"📷 {zo} {'Zählerstand' if zo == 1 else 'Zählerstände'} aus Fotos in Energie übernehmen")
        hm = dok.get("hm") or {}
        if hm.get("ziel"):
            ok = hm.get("sOk")
            # Bezug: letzter Abgleich am PC (neuere Laeufe kennt das Cockpit noch nicht)
            from datetime import datetime
            ref = min(t, datetime.fromtimestamp(dok["upd"] / 1000).date().isoformat()) if dok.get("upd") else t
            alter = tage(ok[:10], ref) if ok else None
            grenze = max(14, int(hm.get("tage") or 7) * 2)
            if alter is None or alter > grenze:
                sonst.append("💾 Sicherung der Ablage " + (f"seit {alter} Tagen nicht gelaufen" if alter is not None else "noch nie gelaufen")
                             + (f" – {hm['sFehler']}" if hm.get("sFehler") else ""))
    alle_op = offene_posten(dok, fin, zu, t)
    for o in (o for o in alle_op if o.get("wv")):
        sonst.append(f"⚖️ Widerspruch {o['titel']}: Stand prüfen (Wiedervorlage {de(o['wv'])})")
    op = [o for o in alle_op if not o.get("wv")]
    for o in op[:5]:
        sonst.append(f"⏰ Rechnung offen? {o['titel']} – {eur(o['betrag'], 2)}, fällig seit {de(o['faellig'])}")
    if len(op) > 5:
        sonst.append(f"⏰ … und {len(op) - 5} weitere offene Rechnungen (Dokumente → offen)")
    if fin and fin.get("tx"):
        neu = max(x["d"] for x in fin["tx"])
        if tage(neu, t) > 14:
            sonst.append(f"🏦 Kontoauszüge holen – neueste Buchung vom {de(neu)}")
        else:
            for e in import_luecken(fin, t):
                sonst.append(f"🏦 Kontoauszug fehlt: {e['name']} (Stand {de(e['stand'])})" + (" – Geschäftskonto" if e["ber"] == "geschaeft" else ""))
        regeln = fin.get("rules") or standard_regeln()
        von = plus_t(t, -90)
        unk = sum(1 for x in fin["tx"] if x["d"] >= von and kategorie(x, regeln, fin.get("pmap") or {}, fin.get("tmap") or {}, fin.get("zmap")) == UNKAT)
        if unk:
            sonst.append(f"🏷️ {unk} Buchungen ohne Kategorie (letzte 90 Tage)")
    if sonst:
        zeilen.append("")
        zeilen.extend(sonst)

    if len(zeilen) == 1:
        zeilen.append("")
        zeilen.append("✓ Diese Woche steht nichts an.")
    spaeter = [e for e in alle if not e["faellig"] and 7 < e["tage"] <= 45]
    if spaeter:
        zeilen.append("")
        zeilen.append("Danach: " + "; ".join(f"{e['titel']} {de(e['datum'])[:6]}" for e in spaeter[:4]))
    return "\n".join(zeilen)


# ----------------------------------------------------------------------------- Monatsbericht (Vormonat)
def monat(ordner, t):
    vt, haus, fw, fin, ek, kfz = (lade(ordner, n) for n in ("vertraege", "haus", "ferienwohnung", "finanzen", "einkaeufe", "auto"))
    d = dt(t).replace(day=1) - timedelta(days=1)
    y, m = d.year, d.month
    pfx = f"{y}-{m:02d}"
    zeilen = [f"📊 Monatsbericht {MONATE[m - 1]} {y}"]

    if fin and fin.get("tx"):
        regeln = fin.get("rules") or standard_regeln()
        neutral = {r["name"] for r in regeln if r.get("neutral")}
        pmap, tmap, konten = fin.get("pmap") or {}, fin.get("tmap") or {}, fin.get("konten") or {}
        ber = {}
        kat = {}
        for x in fin["tx"]:
            if not x["d"].startswith(pfx):
                continue
            c = kategorie(x, regeln, pmap, tmap, fin.get("zmap"))
            if c in neutral:
                continue
            b = (konten.get(x.get("k")) or {}).get("bereich") or "privat"
            e = ber.setdefault(b, [0.0, 0.0])
            if x["b"] > 0:
                e[0] += x["b"]
            else:
                e[1] += x["b"]
                if b == "privat":
                    kat[c] = kat.get(c, 0) + x["b"]
        zeilen.append("")
        for b, name in (("privat", "Privat"), ("geschaeft", "Geschäft")):
            if b in ber:
                ein, aus = ber[b]
                zeilen.append(f"💶 {name}: Einnahmen {eur(ein)} · Ausgaben {eur(-aus)} · Saldo {'+' if ein + aus >= 0 else ''}{eur(ein + aus)}")
        top = sorted(kat.items(), key=lambda kv: kv[1])[:5]
        if top:
            zeilen.append("Größte Ausgaben: " + ", ".join(f"{k} {eur(-v)}" for k, v in top))
        unk = sum(1 for x in fin["tx"] if x["d"].startswith(pfx) and kategorie(x, regeln, pmap, tmap, fin.get("zmap")) == UNKAT)
        if unk:
            zeilen.append(f"🏷️ {unk} Buchungen ohne Kategorie")
        neu = max(x["d"] for x in fin["tx"])
        if neu < f"{pfx}-{letzter(y, m):02d}":
            zeilen.append(f"⚠ Buchungen nur bis {de(neu)} importiert – der Monat ist noch nicht vollständig.")

    if ek and ek.get("bons"):
        korr = ek.get("korr") or {}
        bons = [b for b in ek["bons"] if str(b.get("datum", "")).startswith(pfx) and not (korr.get(b.get("id")) or {}).get("aus")]
        if bons:
            summe = sum(b["summe"] for b in bons)
            karte = sum(b["summe"] for b in bons if ((korr.get(b["id"]) or {}).get("zahlart") or b.get("zahlart")) == "karte")
            bar = sum(b["summe"] for b in bons if ((korr.get(b["id"]) or {}).get("zahlart") or b.get("zahlart")) == "bar")
            zeilen.append(f"🧾 Einkäufe: {len(bons)} Bons, {eur(summe)} (Karte {round(100 * karte / summe) if summe else 0} %, bar {round(100 * bar / summe) if summe else 0} %)")

    if fw:
        tage_m = letzter(y, m)
        apts = max(1, len((fw.get("apartments") or {})))
        naechte, umsatz, n = 0, 0.0, 0
        for b in buchungen(fw):
            nn = tage(b["arr"], b["dep"])
            if nn <= 0:
                continue
            pro = float(b.get("price") or 0) / nn
            drin = sum(1 for i in range(nn) if plus_t(b["arr"], i).startswith(pfx))
            if drin:
                naechte += drin
                umsatz += pro * drin
                n += 1
        if naechte:
            zeilen.append(f"🏡 Ferienwohnung: {naechte} Nächte belegt ({round(100 * naechte / (tage_m * apts))} %), Umsatz {eur(umsatz)}, {n} Buchungen")

    nm_von = f"{t[:7]}-01"
    nm_bis = f"{t[:7]}-{letzter(int(t[:4]), int(t[5:7])):02d}"
    kommend = [e for e in termine(vt, haus, t, kfz) if not e.get("erledigt") and (e["faellig"] or nm_von <= e["datum"] <= nm_bis)]
    if kommend:
        zeilen.append("")
        zeilen.append(f"📅 Im {MONATE[int(t[5:7]) - 1]} fällig:")
        for e in kommend[:8]:
            zeilen.append(f"• {e['titel']} – {de(e['datum'])}")
    return "\n".join(zeilen)


def main(argv):
    if len(argv) < 3 or argv[1] not in ("woche", "monat"):
        print(__doc__)
        return 2
    t = date.today().isoformat()
    if "--heute" in argv:
        t = argv[argv.index("--heute") + 1]
    print(woche(argv[2], t) if argv[1] == "woche" else monat(argv[2], t))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
