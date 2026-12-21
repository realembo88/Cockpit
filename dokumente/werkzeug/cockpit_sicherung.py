"""Cockpit-Datensicherung: lädt das private Daten-Repo als ZIP und legt es in einem Ordner auf dem PC ab (Standard: OneDrive\\Cockpit-Sicherung).

Läuft wöchentlich über die Windows-Aufgabenplanung (Cockpit-Sicherung-einrichten.bat) und meldet den Stand als
sicherung.json ins Daten-Repo – daran erkennt die Startseite, wenn die Sicherung ausbleibt.

Aufruf:
  python cockpit_sicherung.py              Sicherung jetzt anlegen (mit Fenster-Ausgabe)
  python cockpit_sicherung.py --aufgabe    dasselbe ohne Rückfrage (für die Aufgabenplanung)
  python cockpit_sicherung.py --test       nur prüfen: Token, Zugriff aufs Repo, Zielordner – nichts speichern
  python cockpit_sicherung.py --ziel D:\\Sicherung   anderer Zielordner (oder Windows-Variable COCKPIT_SICHERUNG_ZIEL)

Token: COCKPIT_SICHERUNG_TOKEN, sonst COCKPIT_POST_TOKEN oder COCKPIT_KLIMA_TOKEN (Lesen und Schreiben auf dem Daten-Repo).
Aufbewahrt werden die 8 neuesten Sicherungen und zusätzlich je Monat die letzte der vergangenen 12 Monate.
Nur Python-Standardbibliothek.
"""
import argparse, base64, io, json, os, sys, time, urllib.error, urllib.request, zipfile
from datetime import datetime
from pathlib import Path

HIER = Path(__file__).resolve().parent
LOG_DATEI = HIER / "sicherung.log"
STANDARD_REPO = "realembo88/cockpit-daten"
STATUS_DATEI = "sicherung.json"
BEHALTEN_NEUESTE, BEHALTEN_MONATE = 8, 12
PRAEFIX = "cockpit-daten_"


class Fehler(Exception):
    pass


def log(text):
    zeile = datetime.now().strftime("%Y-%m-%d %H:%M:%S") + "  " + text
    try:
        print(zeile, flush=True)
    except (OSError, ValueError):
        pass
    try:
        alt = LOG_DATEI.read_text(encoding="utf-8").splitlines()[-500:] if LOG_DATEI.exists() else []
        LOG_DATEI.write_text("\n".join(alt + [zeile]) + "\n", encoding="utf-8")
    except OSError:
        pass


def umgebung(name):
    t = os.environ.get(name, "").strip()
    if not t and os.name == "nt":   # unter der Aufgabenplanung fehlt eine frisch gesetzte Variable manchmal
        try:
            import winreg
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as k:
                t = str(winreg.QueryValueEx(k, name)[0]).strip()
        except OSError:
            t = ""
    return t


def token_lesen():
    for name in ("COCKPIT_SICHERUNG_TOKEN", "COCKPIT_POST_TOKEN", "COCKPIT_KLIMA_TOKEN"):
        t = umgebung(name)
        if t:
            return t
    return ""


def zielordner(arg):
    z = arg or umgebung("COCKPIT_SICHERUNG_ZIEL")
    if z:
        return Path(os.path.expandvars(os.path.expanduser(z)))
    od = umgebung("OneDrive") or os.environ.get("OneDriveConsumer", "")
    return (Path(od) if od else Path.home() / "OneDrive") / "Cockpit-Sicherung"


class OhneWeiterleitung(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


def gh(methode, url, token, daten=None, roh=False):
    header = {"Authorization": "Bearer " + token, "Accept": "application/vnd.github+json",
              "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "cockpit-sicherung"}
    anfrage = urllib.request.Request(url, headers=header, method=methode)
    if daten is not None:
        anfrage.data = json.dumps(daten).encode("utf-8")
        anfrage.add_header("Content-Type", "application/json")
    oeffner = urllib.request.build_opener(OhneWeiterleitung)
    try:
        with oeffner.open(anfrage, timeout=60) as a:
            inhalt = a.read()
            return a.status, (inhalt if roh else json.loads(inhalt.decode("utf-8") or "{}")), dict(a.headers)
    except urllib.error.HTTPError as e:
        return e.code, (b"" if roh else {}), dict(e.headers or {})
    except (urllib.error.URLError, OSError) as e:
        raise Fehler(f"GitHub nicht erreichbar ({e.__class__.__name__}).")


def zip_holen(repo, token):
    """ZIP des Standardzweigs. GitHub leitet auf codeload.github.com weiter – die Weiterleitung enthält
    einen eigenen, kurzlebigen Schlüssel; der Token wird dorthin bewusst nicht mitgeschickt."""
    code, _, kopf = gh("GET", f"https://api.github.com/repos/{repo}/zipball", token, roh=True)
    if code in (401, 403, 404):
        raise Fehler("GitHub lehnt den Token ab oder kennt das Daten-Repo nicht (Token braucht Lesezugriff auf das Daten-Repo).")
    ort = kopf.get("Location") or kopf.get("location")
    if code not in (301, 302, 307) or not ort:
        raise Fehler(f"GitHub antwortet beim ZIP-Abruf mit {code}.")
    try:
        with urllib.request.urlopen(urllib.request.Request(ort, headers={"User-Agent": "cockpit-sicherung"}), timeout=180) as a:
            return a.read()
    except (urllib.error.URLError, OSError) as e:
        raise Fehler(f"Download des ZIP fehlgeschlagen ({e.__class__.__name__}).")


def pruefen(daten):
    """Gültiges ZIP mit den Datenbereichen? Gibt die Zahl der JSON-Dateien zurück."""
    try:
        z = zipfile.ZipFile(io.BytesIO(daten))
        kaputt = z.testzip()
    except zipfile.BadZipFile:
        raise Fehler("Das geladene ZIP ist beschädigt.")
    if kaputt:
        raise Fehler(f"Das geladene ZIP ist beschädigt ({kaputt}).")
    namen = [n for n in z.namelist() if n.lower().endswith(".json")]
    if not any(n.endswith("/finanzen.json") or n.endswith("/dokumente.json") for n in namen):
        raise Fehler("Im ZIP fehlen die Datenbereiche – falsches Repo?")
    return len(namen)


def aufraeumen(ordner, heute=None):
    """Behält die 8 neuesten und je Monat die neueste der letzten 12 Monate. Gibt (behalten, entfernt) zurück."""
    heute = heute or datetime.now()
    dateien = sorted([p for p in ordner.glob(PRAEFIX + "*.zip") if len(p.stem) >= len(PRAEFIX) + 10], key=lambda p: p.name, reverse=True)
    behalten = set(dateien[:BEHALTEN_NEUESTE])
    grenze = (heute.year * 12 + heute.month) - BEHALTEN_MONATE
    gesehen = set()
    for p in dateien:
        tag = p.stem[len(PRAEFIX):len(PRAEFIX) + 10]
        try:
            d = datetime.strptime(tag, "%Y-%m-%d")
        except ValueError:
            behalten.add(p)          # fremd benannte Datei nie anfassen
            continue
        monat = d.year * 12 + d.month
        if monat > grenze and monat not in gesehen:
            gesehen.add(monat)
            behalten.add(p)
    weg = []
    for p in dateien:
        if p not in behalten:
            try:
                p.unlink()
                weg.append(p.name)
            except OSError as e:
                log(f"WARNUNG: {p.name} nicht gelöscht: {e}")
    return len([p for p in dateien if p in behalten]), weg


def status_melden(repo, token, info):
    url = f"https://api.github.com/repos/{repo}/contents/{STATUS_DATEI}"
    for versuch in range(3):
        code, j, _ = gh("GET", url, token)
        sha = j.get("sha") if code == 200 else None
        ms = int(time.time() * 1000)
        text = json.dumps({"schema": "cockpit/1", "bereich": "sicherung", "updatedAt": ms, "data": dict(info, stand=ms)}, ensure_ascii=False, indent=1)
        body = {"message": "Datensicherung " + datetime.now().strftime("%d.%m. %H:%M"),
                "content": base64.b64encode(text.encode("utf-8")).decode("ascii")}
        if sha:
            body["sha"] = sha
        code, _, _ = gh("PUT", url, token, body)
        if code in (200, 201):
            return True
        if code in (409, 422):
            time.sleep(2 + versuch * 2)
            continue
        raise Fehler(f"Stand nicht gemeldet – GitHub antwortet mit {code} (Token braucht Schreibzugriff).")
    return False


def main(argv=None):
    ap = argparse.ArgumentParser(description="Cockpit-Datensicherung")
    ap.add_argument("--aufgabe", action="store_true")
    ap.add_argument("--test", action="store_true")
    ap.add_argument("--ziel", default="")
    a = ap.parse_args(argv)
    repo = umgebung("COCKPIT_DATEN_REPO") or STANDARD_REPO
    ziel = zielordner(a.ziel)
    token = token_lesen()
    if not token:
        log("FEHLER: Kein Token – Windows-Variable COCKPIT_POST_TOKEN oder COCKPIT_KLIMA_TOKEN setzen (wie bei Post/Raumklima).")
        return 1
    try:
        ziel.mkdir(parents=True, exist_ok=True)
    except OSError as e:
        log(f"FEHLER: Zielordner {ziel} nicht anlegbar: {e}")
        return 1
    if a.test:
        code, j, _ = gh("GET", f"https://api.github.com/repos/{repo}", token)
        if code != 200:
            log(f"FEHLER: Kein Zugriff auf {repo} (GitHub {code}).")
            return 1
        print(f"  ✓ Token gültig, Daten-Repo {repo} erreichbar ({'privat' if j.get('private') else 'ÖFFENTLICH!'}).")
        print(f"  ✓ Zielordner: {ziel}")
        print("Alles bereit (--test: nichts gespeichert).")
        return 0
    try:
        daten = zip_holen(repo, token)
        n = pruefen(daten)
        name = PRAEFIX + datetime.now().strftime("%Y-%m-%d_%H%M") + ".zip"
        tmp = ziel / (name + ".teil")
        tmp.write_bytes(daten)
        tmp.replace(ziel / name)
        anzahl, weg = aufraeumen(ziel)
        log(f"OK: {name} ({len(daten) / 1024 / 1024:.1f} MB, {n} Datenbereiche) in {ziel}" + (f" · entfernt: {', '.join(weg)}" if weg else ""))
        status_melden(repo, token, {"datei": name, "bytes": len(daten), "bereiche": n, "anzahl": anzahl, "ordner": ziel.name})
    except Fehler as e:
        log("FEHLER: " + str(e))
        return 1
    return 0


if __name__ == "__main__":
    code = main()
    if "--aufgabe" not in sys.argv and sys.stdin and sys.stdin.isatty():
        try:
            input("\nZum Schließen die Eingabetaste drücken ...")
        except EOFError:
            pass
    sys.exit(code)
