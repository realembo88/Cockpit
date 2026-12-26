#!/usr/bin/env python3
"""
Cockpit · Smoobu (Raspberry Pi)
Holt zweimal täglich die Buchungen aus Smoobu und trägt sie in ferienwohnung.json im privaten Daten-Repo ein.
Dazu die Preise der nächsten 12 Monate in fewopreise.json (Grundlage der Preisvorschläge im Cockpit).
Preise setzt es in Smoobu nur, wenn das im Cockpit eingeschaltet ist (siehe cockpit_preise.py); Buchungen werden nie geändert. Vom Gast werden ausschließlich Vorname, Initiale und Personenzahl übernommen.

Anmeldung nach dem Verfahren „HMAC“ (https://docs.smoobu.com/#hmac-authentication): API-Schlüssel und Geheimnis
aus Smoobu → Einstellungen → Erweitert → API-Schlüssel. Beides liegt nur in smoobu_zugang.json (Rechte 600).

So passen die neuen Buchungen zu den alten aus dem CSV-Import (gleiche An- und Abreise = gleiche Buchung):
  · vergangene Aufenthalte aus dem CSV bleiben unverändert (Beträge für die Steuer); fehlt dort eine gültige Buchung,
    weil derselbe Zeitraum erst storniert und dann neu gebucht wurde, wird sie nachgetragen,
  · laufende und künftige werden durch den Smoobu-Stand ersetzt,
  · künftige, die es in Smoobu nicht mehr gibt, werden als storniert markiert, nicht gelöscht.

Aufruf:  --einrichten   Zugang abfragen und prüfen
         --test         abrufen und anzeigen, was sich ändern würde – nichts speichern
"""
import argparse
import base64
import copy
import getpass
import hashlib
import hmac
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import cockpit_preise as REGELN  # noqa: E402

ORDNER = Path(os.environ.get("COCKPIT_ORDNER") or Path(__file__).resolve().parent)
ZUGANG = ORDNER / "smoobu_zugang.json"
REPO = os.environ.get("COCKPIT_DATEN_REPO", "").strip() or "realembo88/cockpit-daten"
DATEI = "ferienwohnung.json"
PREISE = "fewopreise.json"
GESENDET = ORDNER / "preise_gesendet.json"
SERVER = "https://login.smoobu.com"
VERGLEICH = ("arr", "dep", "price", "channel", "guest", "adults", "children", "cancelled", "apt")


class Fehler(Exception):
    pass


# ---------------------------------------------------------------- Smoobu
def kopfzeilen(schluessel, geheimnis, methode, pfad, abfrage, zeit=None, nonce=None, inhalt=b""):
    zeit = zeit or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    nonce = nonce or str(uuid.uuid4())
    kanon = "\n".join([methode, pfad, abfrage, zeit, nonce, hashlib.sha256(inhalt).hexdigest(), schluessel])
    sig = base64.b64encode(hmac.new(geheimnis.encode(), kanon.encode(), hashlib.sha256).digest()).decode()
    return {"X-API-Key": schluessel, "X-Timestamp": zeit, "X-Nonce": nonce, "X-Signature": sig,
            "Accept": "application/json", "User-Agent": "cockpit-smoobu"}


def smoobu(zugang, pfad, senden=None, **werte):
    """Lesen (GET) oder, mit senden={...}, schreiben (POST)"""
    methode, roh = ("GET", b"") if senden is None else ("POST", json.dumps(senden).encode())
    abfrage = urllib.parse.urlencode(sorted(werte.items()), quote_via=urllib.parse.quote)
    a = urllib.request.Request(SERVER + pfad + ("?" + abfrage if abfrage else ""),
                               method=methode, data=roh or None,
                               headers=dict(kopfzeilen(zugang["schluessel"], zugang["geheimnis"], methode, pfad, abfrage, inhalt=roh), **({"Content-Type": "application/json"} if roh else {})))
    try:
        with urllib.request.urlopen(a, timeout=30) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        if e.code in (401, 403):
            raise Fehler("Smoobu lehnt die Anmeldung ab – Schlüssel und Geheimnis prüfen, Uhrzeit des Pi muss stimmen.")
        raise Fehler(f"Smoobu antwortet mit Fehler {e.code}.")
    except (urllib.error.URLError, OSError, ValueError) as e:
        raise Fehler(f"Smoobu nicht erreichbar ({e.__class__.__name__}).")


def kurzname(n):
    t = str(n or "").split()
    return "" if not t else t[0] if len(t) == 1 else f"{t[0]} {t[-1][0]}."


def zahl(x):
    try:
        return round(float(x), 2)
    except (TypeError, ValueError):
        return 0


def buchung(o, jetzt):
    arr, dep = str(o.get("arrival") or "")[:10], str(o.get("departure") or "")[:10]
    if len(arr) != 10 or len(dep) != 10 or not o.get("id"):
        return None
    ap = o.get("apartment") or {}
    return {"id": str(o["id"]), "apt": str(ap.get("id") or ""), "arr": arr, "dep": dep, "price": zahl(o.get("price")),
            "channel": (o.get("channel") or {}).get("name") or "Direkt",
            "guest": kurzname(o.get("guest-name") or f"{o.get('firstname') or ''} {o.get('lastname') or ''}"),
            "adults": int(zahl(o.get("adults"))), "children": int(zahl(o.get("children"))),
            "cancelled": "cancel" in str(o.get("type") or "").lower(), "blocked": bool(o.get("is-blocked-booking")),
            "commission": None, "created": str(o.get("created-at") or "")[:10], "upd": jetzt}


def abrufen(zugang, von, bis, jetzt):
    wohnungen = {str(a["id"]): a.get("name") or "" for a in smoobu(zugang, "/api/apartments").get("apartments", []) if a.get("id")}
    out, seite = [], 1
    while True:
        j = smoobu(zugang, "/api/reservations", **{"from": von, "to": bis, "showCancellation": "true", "excludeBlocked": "true",
                                                    "pageSize": "100", "page": str(seite)})
        out += [b for b in (buchung(o, jetzt) for o in j.get("bookings", [])) if b and not b["blocked"]]
        if seite >= int(j.get("page_count") or 1):
            return wohnungen, out
        seite += 1
        if seite > 50:
            raise Fehler("Unerwartet viele Seiten von Smoobu – abgebrochen.")


def preise_abrufen(zugang, wohnungen, heute):
    """Je Wohnung: {Datum: [Preis, Mindestnächte, verfügbar]}"""
    bis = (date.fromisoformat(heute) + timedelta(days=365)).isoformat()
    out = {}
    for i in wohnungen:
        j = smoobu(zugang, "/api/rates", **{"apartments[]": i, "start_date": heute, "end_date": bis})
        tage = (j.get("data") or {}).get(i) if isinstance(j.get("data"), dict) else None
        if not isinstance(tage, dict) or not tage:
            raise Fehler("Smoobu liefert keine Preise.")
        out[i] = {t: [None if w.get("price") is None else zahl(w["price"]), w.get("min_length_of_stay"), 1 if w.get("available") else 0]
                  for t, w in sorted(tage.items()) if isinstance(w, dict)}
    return out


def preise_einarbeiten(alt, preise, wohnungen, regeln, jetzt):
    """Hängt an jede Nacht den Grundpreis an: den zuerst gesehenen Preis. Neu gesetzt wird er nur auf Wunsch (regeln.grundNeu)."""
    alt = alt if isinstance(alt, dict) else {}
    wunsch = (regeln or {}).get("grundNeu") or 0
    neu = wunsch > (alt.get("grundStand") or 0)
    out = {"stand": jetzt, "grundStand": jetzt if neu or not alt.get("grundStand") else alt["grundStand"], "wohnungen": {}}
    for i, tage in preise.items():
        vorher = {} if neu else ((alt.get("wohnungen") or {}).get(i) or {}).get("tage") or {}
        out["wohnungen"][i] = {"name": wohnungen.get(i) or "", "tage": {
            t: w + [vorher[t][3] if t in vorher and len(vorher[t]) > 3 and vorher[t][3] is not None else w[0]] for t, w in tage.items()}}
    return out


def preise_text(preise):
    werte = [w[0] for tage in preise.values() for w in tage.values() if w[0] is not None]
    frei = sum(1 for tage in preise.values() for w in tage.values() if w[2])
    return f"Preise für {sum(len(t) for t in preise.values())} Nächte gelesen, {frei} frei" + (f", {min(werte):.0f} bis {max(werte):.0f} €" if werte else ", aber kein Preis hinterlegt")


def preise_uebertragen(zugang, d, alt, belegt, roh, heute, jetzt, nur_test, wohnungen):
    """Setzt Preise in Smoobu, wenn im Cockpit eingeschaltet. d (neuer Stand für fewopreise.json) wird ergänzt. Gibt Zeilen für das Protokoll zurück."""
    auto = (roh or {}).get("auto") or {}
    modus = auto.get("modus") if auto.get("modus") in ("test", "an", "zurueck") else "aus"
    d["version"] = REGELN.VERSION
    d["protokoll"] = list(alt.get("protokoll") or [])[-REGELN.PROTOKOLL_MAX:]
    r, fehler, n = REGELN.regeln(roh), "", 0
    if (roh or {}).get("grundNeu", 0) > (alt.get("grundStand") or 0):
        alt, gemerkt = {}, {}                 # Grundpreise neu festgelegt: alles gilt wieder als normal
        if not nur_test:
            REGELN.merken(GESENDET, {})
    else:
        gemerkt = REGELN.gemerkte(GESENDET)
    if modus in ("test", "an") and not r:
        fehler, modus = "Die Regeln enthalten ungültige Werte.", "aus"
    elif modus in ("test", "an") and not r["min"]:
        fehler, modus = "Es ist kein Mindestpreis eingetragen.", "aus"
    zeilen = []
    for i, w in d["wohnungen"].items():
        av = (alt.get("wohnungen") or {}).get(i) or {}
        if modus == "aus":
            w["gesetzt"], w["hand"] = {t: p for t, p in (av.get("gesetzt") or {}).items() if t >= heute}, av.get("hand") or {}
            continue
        plan, gesetzt, hand = REGELN.planen(w["tage"], av, modus, auto.get("nacht"), r, belegt, heute, gemerkt.get(i))
        w["gesetzt"], w["hand"] = gesetzt, hand
        for t, a, b, gr in plan if nur_test else plan[:0]:
            zeilen.append(f"    {t}: {a:.0f} -> {b:.0f} € ({gr})")
        if not plan or nur_test:
            n += len(plan)
            continue
        gemerkt[i] = dict(gesetzt, **{x[0]: x[2] for x in plan})
        REGELN.merken(GESENDET, gemerkt)
        try:
            gut, f, frisch = REGELN.uebertragen(lambda pfad, inhalt: smoobu(zugang, pfad, inhalt), lambda: preise_abrufen(zugang, {i: ""}, heute)[i], i, w["tage"], plan)
        except Fehler as e:
            gut, f, frisch = [], str(e), None
        fehler = f or fehler
        for t, a, b, gr in gut:
            w["tage"][t][0] = b
            if modus == "zurueck":
                gesetzt.pop(t, None)
            else:
                gesetzt[t] = b
            d["protokoll"].append([jetzt, t, a, b, gr])
        n += len(gut)
    d["protokoll"] = d["protokoll"][-REGELN.PROTOKOLL_MAX:]
    d["status"] = {"modus": modus, "wunsch": auto.get("modus") or "aus", "t": jetzt, "n": n, "fehler": fehler, "auftrag": auto.get("t") or 0}
    if modus == "test":
        w = next(iter(d["wohnungen"].values()))
        x = w["tage"].get(auto.get("nacht") or "") or []
        d["status"]["test"] = {"nacht": auto.get("nacht"), "preis": x[0] if x else None, "grund": x[3] if len(x) > 3 else None, "ok": auto.get("nacht") in w["gesetzt"], "hand": auto.get("nacht") in w["hand"]}
    if modus != "aus" or fehler:
        kopf = {"test": "Test mit einer Nacht", "an": "Automatik an", "zurueck": "Zurück zum Grundpreis", "aus": "Automatik aus"}[modus]
        zeilen.insert(0, f"  {kopf}: {n} {'Änderung' if n == 1 else 'Änderungen'}" + (" geplant" if nur_test else " in Smoobu gesetzt") + (f" – FEHLER: {fehler}" if fehler else ""))
    return zeilen


def preise_stand(token, preise, wohnungen, daten, zugang, heute, jetzt, nur_test):
    """Preise einarbeiten, bei Bedarf übertragen, Stand ins Daten-Repo schreiben."""
    datei, sha = holen(token, PREISE)
    alt, roh = (datei or {}).get("data") or {}, daten.get("regeln")
    d = preise_einarbeiten(alt, preise, wohnungen, roh, jetzt)
    zeilen = preise_uebertragen(zugang, d, alt, REGELN.belegung(daten["bookings"].values()), roh, heute, jetzt, nur_test, wohnungen)
    if nur_test:
        return zeilen
    inhalt = json.dumps({"schema": "cockpit/1", "bereich": "fewopreise", "updatedAt": jetzt, "data": d}, ensure_ascii=False, separators=(",", ":"))
    body = {"message": "Ferienwohnung: Preise " + datetime.now().strftime("%d.%m. %H:%M"), "content": base64.b64encode(inhalt.encode()).decode()}
    for versuch in range(4):
        if sha:
            body["sha"] = sha
        code, _ = gh("PUT", token, body, PREISE)
        if code in (200, 201):
            return zeilen
        if code not in (409, 422):
            raise Fehler(f"Speichern der Preise abgelehnt (Antwort {code}).")
        time.sleep(3 + 3 * versuch)
        sha = holen(token, PREISE)[1]
    raise Fehler("Speichern der Preise mehrfach kollidiert.")


# ---------------------------------------------------------------- Zusammenführen
def einarbeiten(alt, wohnungen, neue, heute, bis, jetzt):
    """Liefert (Daten, Bericht). alt bleibt unverändert."""
    d = copy.deepcopy(alt) if isinstance(alt, dict) else {}
    d.setdefault("apartments", {})
    d.setdefault("bookings", {})
    B, A = d["bookings"], d["apartments"]
    ber = {"neu": 0, "geaendert": 0, "ersetzt": 0, "storniert": 0, "preis": [], "nachgetragen": [], "widerspruch": []}
    # Wohnungen: vorhandene Kennung weiterbenutzen, sonst zählt die Auslastung eine Wohnung doppelt
    karte = {}
    for i, n in wohnungen.items():
        gleich = [i] if i in A else [k for k, v in A.items() if str(v).strip().lower() == n.strip().lower()]
        if not gleich and len(A) == 1 and len(wohnungen) == 1:
            gleich = list(A)
        karte[i] = gleich[0] if gleich else i
        if not gleich:
            A[i] = n
    nach_tag = {}
    for k, b in B.items():
        if k.startswith("csv-"):
            nach_tag.setdefault((b.get("arr"), b.get("dep")), []).append(k)
    gueltig = {(b["arr"], b["dep"]) for b in neue if not b["cancelled"]}
    for b in sorted(neue, key=lambda x: x["cancelled"]):      # gültige zuerst: sie bekommen den CSV-Eintrag
        b = dict(b, apt=karte.get(b["apt"], b["apt"]))
        tag = (b["arr"], b["dep"])
        alt_b = B.get(b["id"])
        if alt_b is not None:
            if any(alt_b.get(f) != b.get(f) for f in VERGLEICH):
                B[b["id"]] = dict(alt_b, **b)
                ber["geaendert"] += 1
            continue
        csv = nach_tag.get(tag) or []
        if csv and b["dep"] < heute:
            c = B[csv[0]]
            if c.get("cancelled") and not b["cancelled"]:
                # Storniert und für dieselben Tage neu gebucht: der CSV-Import kannte je Zeitraum nur einen Eintrag
                B[b["id"]] = b
                ber["nachgetragen"].append((b["arr"], b["price"]))
                continue
            if b["cancelled"] and not c.get("cancelled") and tag not in gueltig:
                ber["widerspruch"].append(b["arr"])
            if not b["cancelled"] and abs(zahl(c.get("price")) - b["price"]) >= 0.01:
                ber["preis"].append((b["arr"], zahl(c.get("price")), b["price"]))
            continue
        if csv:
            for k in csv:
                B.pop(k, None)
            nach_tag[tag] = []
            ber["ersetzt"] += 1
        else:
            ber["neu"] += 1
        B[b["id"]] = b
    if neue:      # nur bei gelungenem Abruf mit Inhalt: künftige CSV-Buchungen, die Smoobu nicht mehr kennt
        for k, b in B.items():
            if k.startswith("csv-") and heute <= str(b.get("arr")) <= bis and not b.get("cancelled"):
                b["cancelled"], b["upd"] = True, jetzt
                ber["storniert"] += 1
    d["lastSync"], d["quelle"] = jetzt, "pi"
    d["_summary"] = kennzahl(d, heute)
    return d, ber


def kennzahl(d, heute):
    """wie summaryFor() in ferienwohnung/index.html"""
    gueltig = [b for b in d["bookings"].values() if not b.get("cancelled") and not b.get("blocked")]
    if not gueltig:
        return {"k": "—", "s": "Noch keine Buchungen"}
    y, naechte, umsatz = int(heute[:4]), 0, 0.0
    for b in gueltig:
        a, e = date.fromisoformat(b["arr"]), date.fromisoformat(b["dep"])
        n = (e - a).days
        im = sum(1 for i in range(max(n, 0)) if (a + timedelta(days=i)).year == y)
        naechte += im
        umsatz += (b.get("price") or 0) / n * im if n > 0 else 0
    tage = (date(y + 1, 1, 1) - date(y, 1, 1)).days * max(1, len(d["apartments"]))
    an = min((b["arr"] for b in gueltig if b["arr"] >= heute), default=None)
    mon = ["Jan.", "Feb.", "März", "Apr.", "Mai", "Juni", "Juli", "Aug.", "Sept.", "Okt.", "Nov.", "Dez."]
    return {"k": f"{int(umsatz + 0.5):,}".replace(",", ".") + " €",
            "s": f"Auslastung {y} {int(naechte / tage * 100 + 0.5)} %" + (f" · nächste Anreise {int(an[8:])}. {mon[int(an[5:7]) - 1]}" if an else "")}


# ---------------------------------------------------------------- GitHub (privates Daten-Repo)
def gh(methode, token, daten=None, datei=DATEI):
    a = urllib.request.Request(f"https://api.github.com/repos/{REPO}/contents/{datei}", method=methode,
                               data=json.dumps(daten).encode() if daten else None,
                               headers={"Authorization": "Bearer " + token, "User-Agent": "cockpit-smoobu", "X-GitHub-Api-Version": "2022-11-28",
                                        "Accept": "application/vnd.github+json", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(a, timeout=30) as r:
            return r.status, json.loads(r.read().decode() or "{}")
    except urllib.error.HTTPError as e:
        return e.code, {}
    except (urllib.error.URLError, OSError) as e:
        raise Fehler(f"GitHub nicht erreichbar ({e.__class__.__name__}).")


def holen(token, datei=DATEI):
    code, j = gh("GET", token, datei=datei)
    if code == 404:
        return None, None
    if code != 200 or not j.get("content"):
        raise Fehler(f"Daten-Repo nicht lesbar (Antwort {code}) – Token prüfen.")
    return json.loads(base64.b64decode(j["content"]).decode("utf-8")), j["sha"]


def lauf(nur_test):
    try:
        zugang = json.loads(ZUGANG.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raise Fehler("Smoobu-Zugang fehlt – mit --einrichten anlegen.")
    token = os.environ.get("COCKPIT_TOKEN", "").strip()
    if not token:
        raise Fehler("COCKPIT_TOKEN fehlt.")
    jetzt, heute = int(time.time() * 1000), date.today().isoformat()
    von, bis = f"{int(heute[:4]) - 1}-01-01", f"{int(heute[:4]) + 2}-12-31"
    wohnungen, neue = abrufen(zugang, von, bis, jetzt)
    # Preise sind Zugabe: klappt das nicht, laufen die Buchungen trotzdem
    preise, preis_info = None, ""
    try:
        preise = preise_abrufen(zugang, wohnungen, heute)
        preis_info = "  " + preise_text(preise)
    except Fehler as e:
        preis_info = f"  Preise nicht gelesen: {e}"
    for versuch in range(4):
        datei, sha = holen(token)
        d, ber = einarbeiten((datei or {}).get("data"), wohnungen, neue, heute, bis, jetzt)
        text = (f"{len(neue)} Buchungen abgerufen: {ber['neu']} neu, {ber['geaendert']} geändert, "
                f"{ber['ersetzt']} aus dem CSV ersetzt, {ber['storniert']} nicht mehr in Smoobu")
        hinweise = [f"  Nachgetragen: Anreise {arr}, {b:.2f} € – im Cockpit stand für diese Tage nur eine Stornierung" for arr, b in ber["nachgetragen"]]
        hinweise += [f"  Bitte prüfen: Anreise {arr} ist in Smoobu storniert, im Cockpit gültig (bleibt so)" for arr in ber["widerspruch"]]
        if hinweise:
            print("\n".join(hinweise))
        if nur_test:
            print("  " + text)
            print("  Kachel: " + d["_summary"]["k"] + " · " + d["_summary"]["s"])
            for arr, a, b in ber["preis"][:10]:
                print(f"  Hinweis: Anreise {arr} – Betrag im Cockpit {a:.2f} €, in Smoobu {b:.2f} € (bleibt wie im Cockpit)")
            print(preis_info)
            if preise:
                print("\n".join(preise_stand(token, preise, wohnungen, d, zugang, heute, jetzt, True)) or "  Automatik aus")
            print("  (Test: nichts gespeichert)")
            return
        inhalt = json.dumps({"schema": "cockpit/1", "bereich": "ferienwohnung", "updatedAt": jetzt, "data": d}, ensure_ascii=False, indent=1)
        body = {"message": "Ferienwohnung: Smoobu-Abgleich " + datetime.now().strftime("%d.%m. %H:%M"), "content": base64.b64encode(inhalt.encode()).decode()}
        if sha:
            body["sha"] = sha
        code, _ = gh("PUT", token, body)
        if code in (200, 201):
            print("OK: " + text)
            if preise:
                try:
                    preis_info = "\n".join([preis_info] + preise_stand(token, preise, wohnungen, d, zugang, heute, jetzt, False))
                except Fehler as e:
                    preis_info = f"  Preise nicht gespeichert: {e}"
            print(preis_info)
            return
        if code not in (409, 422):
            raise Fehler(f"Speichern abgelehnt (Antwort {code}).")
        time.sleep(3 + 3 * versuch)
    raise Fehler("Speichern mehrfach kollidiert – der nächste Lauf versucht es wieder.")


def einrichten(stdin=False):
    if stdin:      # Pi-Installer: erste Zeile Schlüssel, zweite Zeile Geheimnis
        z = dict(zip(("schluessel", "geheimnis"), [x.strip() for x in sys.stdin.read().splitlines()] + ["", ""]))
        return zugang_speichern(z)
    print("  Smoobu → Einstellungen → Erweitert → API-Schlüssel: Schlüssel anlegen, dann das Geheimnis erzeugen (wird nur einmal gezeigt).")
    z = {"schluessel": getpass.getpass("  API-Schlüssel einfügen (unsichtbar): ").strip(),
         "geheimnis": getpass.getpass("  Geheimnis einfügen (unsichtbar): ").strip()}
    zugang_speichern(z)


def zugang_speichern(z):
    if not z["schluessel"] or not z["geheimnis"]:
        raise Fehler("Nichts eingegeben – abgebrochen.")
    n = len(smoobu(z, "/api/apartments").get("apartments", []))
    with open(os.open(ZUGANG, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
        json.dump(z, f)
    print(f"  OK: Anmeldung klappt, Unterkünfte gefunden: {n}")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--einrichten", action="store_true")
    p.add_argument("--einrichten-stdin", action="store_true", help=argparse.SUPPRESS)
    p.add_argument("--test", action="store_true")
    p.add_argument("--aufgabe", action="store_true", help=argparse.SUPPRESS)
    arg = p.parse_args()
    try:
        einrichten(arg.einrichten_stdin) if arg.einrichten or arg.einrichten_stdin else lauf(arg.test)
    except Fehler as e:
        print("FEHLER: " + str(e))
        sys.exit(1)
