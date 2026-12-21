"""Holt öffentliche Börsenkurse (GME, Dow Jones, ETFs, Bitcoin und Einzelaktien für Finanzen → Vermögen) serverseitig und schreibt kurse.json.
Je Kurs steht die Währung in "cur" (USD, GBp = Pence …); "fx" enthält Euro-Wechselkurse (1 EUR = x Fremdwährung).
Läuft als GitHub Action; der Browser kann Yahoo/Stooq wegen CORS nicht direkt abfragen.
Enthält nur öffentliche Marktdaten, keine Bestände."""
import csv, html, io, json, re, sys, time, urllib.request

UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36",
      "Accept": "application/json,text/csv,*/*"}
SYMBOLE = {"GME": {"yahoo": "GME", "stooq": "gme.us", "range": "1mo", "cnbc": "GME", "google": "GME:NYSE"},
           "DJI": {"yahoo": "%5EDJI", "stooq": "%5Edji", "range": "1mo", "cnbc": ".DJI", "google": ".DJI:INDEXDJX"},
           # ETFs und Bitcoin für Finanzen → Vermögen – nur Kürzel, keine Bestände
           "GERD.DE": {"yahoo": "GERD.DE", "stooq": "gerd.de", "range": "1mo", "cur": "EUR"},
           "K0MR.DE": {"yahoo": "K0MR.DE", "stooq": "k0mr.de", "range": "1mo", "cur": "EUR"},
           "VWCE.DE": {"yahoo": "VWCE.DE", "stooq": "vwce.de", "range": "1mo", "cur": "EUR"},
           "EUNL.DE": {"yahoo": "EUNL.DE", "stooq": "eunl.de", "range": "1mo", "cur": "EUR"},
           "BTC-EUR": {"yahoo": "BTC-EUR", "range": "1mo", "cur": "EUR"},
           # Einzelaktien für Finanzen → Vermögen – nur Kürzel, keine Bestände
           "ACHR": {"yahoo": "ACHR", "stooq": "achr.us", "range": "1mo", "cnbc": "ACHR", "google": "ACHR:NYSE", "cur": "USD"},
           "IQMX": {"yahoo": "IQMX", "stooq": "iqmx.us", "range": "1mo", "cnbc": "IQMX", "google": "IQMX:NASDAQ", "cur": "USD"},
           "RMR":  {"yahoo": "RMR.L", "stooq": "rmr.uk", "range": "1mo", "cnbc": "RMR-GB", "google": "RMR:LON", "cur": "GBp"}}
for _k in ("GME", "DJI"): SYMBOLE[_k].setdefault("cur", "USD")

def warn(*a):
    print("::warning::" + " ".join(str(x) for x in a)[:300])

# Yahoo antwortet auf Browser-Kennungen von GitHub-Servern oft mit 429 – eine eigene Kennung plus kurze Pause hilft
UA_YAHOO = {"User-Agent": "cockpit-kurse/1.0 (+https://github.com/realembo88/Cockpit)", "Accept": "application/json,*/*"}

def holen(url, kopf=None):
    req = urllib.request.Request(url, headers=kopf or UA)
    with urllib.request.urlopen(req, timeout=20) as r:
        return r.read().decode("utf-8", "replace")

def yahoo(sym, rng):
    for host in ("query1", "query2"):
        try:
            time.sleep(1.5)
            j = json.loads(holen("https://%s.finance.yahoo.com/v8/finance/chart/%s?interval=1d&range=%s" % (host, sym, rng), UA_YAHOO))
            res = j["chart"]["result"][0]; m = res["meta"]
            if not (m.get("regularMarketPrice") or 0) > 0: continue
            ts = res.get("timestamp") or []; cl = ((res.get("indicators") or {}).get("quote") or [{}])[0].get("close") or []
            hist = [[time.strftime("%Y-%m-%d", time.gmtime(t)), round(c, 3)] for t, c in zip(ts, cl) if isinstance(c, (int, float))]
            return {"price": m["regularMarketPrice"], "prev": m.get("chartPreviousClose") or m.get("previousClose"),
                    "t": m.get("regularMarketTime"), "hist": hist, "src": "Yahoo Finance", "cur": m.get("currency")}
        except Exception as e:
            warn("Yahoo", host, sym, "→", e)
    return None

def stooq(sym):
    try:
        rows = list(csv.DictReader(io.StringIO(holen("https://stooq.com/q/l/?s=%s&f=sd2t2ohlc&h&e=csv" % sym))))
        c = float(rows[0]["Close"])
        if c > 0:
            return {"price": c, "prev": None, "t": None, "hist": [], "src": "Stooq", "datum": rows[0].get("Date")}
    except Exception as e:
        warn("Stooq", sym, "→", e)
    return None

def zahl(x):
    x = str(x or "").replace(",", "").replace("%", "").strip()
    try: return float(x)
    except ValueError: return None

def cnbc(sym):
    try:
        j = json.loads(holen("https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=%s"
                             "&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json" % sym.replace(".", "%2E")))
        q = j["FormattedQuoteResult"]["FormattedQuote"][0]
        c = zahl(q.get("last")); pc = zahl(q.get("previous_day_closing"))
        if c and c > 0:
            cur = {"GBX": "GBp", "GBp": "GBp"}.get(q.get("currencyCode"), q.get("currencyCode") or None)
            return {"price": c, "prev": pc, "t": None, "hist": [], "src": "CNBC", "cur": cur}
        warn("CNBC", sym, "→ kein Kurs", str(q)[:120])
    except Exception as e:
        warn("CNBC", sym, "→", e)
    return None

def google(sym):
    try:
        t = holen("https://www.google.com/finance/quote/%s?hl=en" % sym)
        m = re.search(r'data-last-price="([0-9.]+)"', t)
        pc = re.search(r'Previous close</div>.*?>\$?([0-9,.]+)<', t, re.S)
        if m and float(m.group(1)) > 0:
            return {"price": float(m.group(1)), "prev": zahl(pc.group(1)) if pc else None, "t": None, "hist": [], "src": "Google Finance"}
        warn("Google", sym, "→ kein Kurs im Seitentext")
    except Exception as e:
        warn("Google", sym, "→", e)
    return None

def wechselkurse(alt):
    """Euro-Wechselkurse (EZB über Frankfurter), sonst Yahoo, sonst letzter Stand."""
    for url in ("https://api.frankfurter.dev/v1/latest?base=EUR&symbols=USD,GBP", "https://api.frankfurter.app/latest?from=EUR&to=USD,GBP"):
        try:
            r = json.loads(holen(url)).get("rates") or {}
            if r.get("USD") and r.get("GBP"):
                return {"USD": r["USD"], "GBP": r["GBP"], "t": int(time.time() * 1000), "src": "EZB (Frankfurter)"}
        except Exception as e:
            warn("Frankfurter", url, "→", e)
    fx = {}
    for cur, sym in (("USD", "EURUSD%3DX"), ("GBP", "EURGBP%3DX")):
        q = yahoo(sym, "5d")
        if q: fx[cur] = q["price"]
    if len(fx) == 2:
        fx.update({"t": int(time.time() * 1000), "src": "Yahoo Finance"}); return fx
    return alt.get("fx")

def main(alt_pfad, neu_pfad):
    try: alt = json.load(open(alt_pfad))
    except Exception: alt = {}
    out = {"ts": int(time.time() * 1000)}; neu = 0
    for k, s in SYMBOLE.items():
        q = (yahoo(s["yahoo"], s["range"]) or (s.get("cnbc") and cnbc(s["cnbc"])) or (s.get("google") and google(s["google"]))
             or (s.get("stooq") and stooq(s["stooq"])))
        if q:
            if not q.get("cur"): q["cur"] = s.get("cur")
            q["abruf"] = out["ts"]
            if not q.get("hist"):   # Quelle ohne Verlauf: eigenen Tagesverlauf fortschreiben (letzter Kurs je Tag, 31 Tage)
                tag = time.strftime("%Y-%m-%d", time.gmtime()); h = {d: v for d, v in ((alt.get(k) or {}).get("hist") or [])}
                h[tag] = round(q["price"], 3); q["hist"] = [[d, h[d]] for d in sorted(h)][-31:]
            out[k] = q; neu += 1
        elif k in alt: out[k] = alt[k]          # Ausfall: letzten Stand behalten (mit altem Abrufzeitpunkt)
    fx = wechselkurse(alt)
    if fx: out["fx"] = fx
    json.dump(out, open(neu_pfad, "w"), separators=(",", ":"))
    print("Kurse:", {k: (out[k].get("price"), out[k].get("cur"), out[k].get("src")) for k in SYMBOLE if k in out})
    return 0 if neu else 1

if __name__ == "__main__":
    sys.exit(main(sys.argv[1], sys.argv[2]))
