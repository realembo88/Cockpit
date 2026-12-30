"""Prüft den Pi-Dienst cockpit_energie.py: Gas/Wasser über ein nachgestelltes ESPHome-Board, Neustart, Ausfall, eingefrorene evcc-Werte."""
import json, os, sys, tempfile, threading, time, unittest
from datetime import datetime
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
sys.dont_write_bytecode = True
os.environ["TZ"] = "Europe/Berlin"; time.tzset()
sys.path.insert(0, str(Path(__file__).parent.parent / "energie" / "werkzeug"))
import cockpit_energie as C
import evcc_wache as W

T0 = datetime(2026, 1, 12, 10, 0, 5).timestamp()
leer = lambda: {"q": {}, "letzte": None, "gesendet": 0, "live": None, "tarif": None}
menge = lambda z, art, tag="2026-01-12": sum(e[0] for e in z["zaehler"][art]["q"].get(tag, []) if e)
sek = lambda z, art, tag="2026-01-12": sum(e[1] for e in z["zaehler"][art]["q"].get(tag, []) if e)
evcc = lambda haus, netz: {"pv": 0.0, "netz": netz, "akku": 0.0, "haus": haus, "wb": 0.0, "soc": 1, "tarif": {"bezug": .3, "einsp": .08}}


class Test(unittest.TestCase):
    def test_zuwachs_und_neustart(self):
        z = leer()
        for i in range(21):
            C.zaehler_einbuchen(z, "gas", i * 0.01, 1000 + i * 30, T0 + i * 30)
        self.assertAlmostEqual(menge(z, "gas"), .20); self.assertAlmostEqual(sek(z, "gas"), 600)
        C.zaehler_einbuchen(z, "gas", .01, 12, T0 + 630)          # Board neu gestartet, ein Impuls seitdem
        self.assertAlmostEqual(menge(z, "gas"), .21)

    def test_ausfall_verliert_nichts(self):
        z = leer()
        C.zaehler_einbuchen(z, "wasser", 1000, None, T0); C.zaehler_einbuchen(z, "wasser", 1120, None, T0 + 7200)
        self.assertAlmostEqual(menge(z, "wasser"), 120); self.assertEqual(sek(z, "wasser"), 0)
        self.assertEqual(z["zaehler"]["wasser"]["fen"], [])

    def test_umgestellt_zaehlt_nicht(self):
        z = leer()
        for i, s in enumerate((5, 977000, 977001, 0)):
            C.zaehler_einbuchen(z, "wasser", s, None, T0 + i * 30)
        self.assertAlmostEqual(menge(z, "wasser"), 1)

    def test_einheit(self):
        self.assertEqual(C.faktor_aus("wasser", "599.94 m³"), 1000); self.assertEqual(C.faktor_aus("wasser", "12 L"), 1)
        self.assertEqual({C.kennung(x) for x in ("sensor-gas_impulse", "sensor/Gas Impulse", "Gas Impulse")}, {"gas_impulse"})

    def test_board_alt_und_neu(self):
        class H(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200); self.send_header("Content-Type", "text/event-stream"); self.end_headers()
                for j in ({"id": "binary_sensor/Gas Kontakt", "value": True, "state": "ON"}, {"id": "sensor/Gas Impulse", "name": "Gas Impulse", "value": 42, "state": "42"},
                          {"id": "sensor-laufzeit", "value": 99, "state": "99 s"}):
                    self.wfile.write(("retry: 30000\nevent: state\ndata: " + json.dumps(j) + "\n\n").encode())
                self.wfile.flush(); time.sleep(3)                 # Verbindung bleibt offen
            def log_message(self, *a): pass
        s = HTTPServer(("127.0.0.1", 0), H); threading.Thread(target=s.serve_forever, daemon=True).start()
        t = time.time(); w = C.board_lesen(f"http://127.0.0.1:{s.server_port}/", ["gas_impulse", "laufzeit"])
        self.assertLess(time.time() - t, 2); self.assertEqual((w["gas_impulse"]["wert"], w["laufzeit"]["wert"]), (42, 99)); self.assertNotIn("gas_kontakt", w)
        z = leer(); C.zaehler_lesen(z, {"gas": {"adresse": f"127.0.0.1:{s.server_port}", "name": "Gas Impulse", "faktor": .01}})
        self.assertAlmostEqual(z["zaehler"]["gas"]["stand"], .42); s.shutdown()
        C.zaehler_lesen(z, {"wasser": {"adresse": "127.0.0.1:1", "name": "x", "faktor": 0}})       # nicht erreichbar: kein Abbruch
        self.assertNotIn("wasser", C.datei_bauen(z, None, time.time())["data"]["zaehler"])

    def test_eingefroren(self):
        z = leer()
        for i in range(120):                                       # 1 Std. exakt gleiche Werte
            C.einbuchen(z, evcc(584.0, 584.0), T0 + i * 30)
        s = C.tagessumme(z["q"]["2026-01-12"])
        self.assertLessEqual(s[-1], 600); self.assertEqual(z["live"]["starr"], int(T0 * 1000))
        for i in range(120, 160):                                  # danach wieder lebendig
            C.einbuchen(z, evcc(500.0 + i, 500.0 + i), T0 + i * 30)
        self.assertNotIn("starr", z["live"]); self.assertAlmostEqual(C.tagessumme(z["q"]["2026-01-12"])[-1], s[-1] + 39 * 30)

    def test_datei(self):
        z = leer(); self.assertNotIn("zaehler", C.datei_bauen(z, None, T0)["data"])
        for i in range(5):
            C.zaehler_einbuchen(z, "wasser", i * 2, None, T0 + i * 30)
        alt = {"data": {"zaehler": {"wasser": {"tage": {"2025-12-01": [300, 86400]}}, "gas": {"tage": {"2025-12-01": [9, 86400]}}}}}
        d = C.datei_bauen(z, alt, T0 + 130)["data"]["zaehler"]
        self.assertEqual(d["wasser"]["tage"], {"2025-12-01": [300, 86400], "2026-01-12": [8, 120]}); self.assertEqual(d["wasser"]["m10"], 8); self.assertIn("gas", d)


class Wache(unittest.TestCase):
    F = lambda self, t: (t - 5, "192.168.0.9")
    def lauf(self, z, t, box, fehler=True):
        return W.schritt(z, self.F(t) if fehler else None, box, t)

    def test_neustart_und_fehlende_ladung(self):
        ruhig, laedt = (lambda e: {"laedt": False, "eto": e}), (lambda e: {"laedt": True, "eto": e})
        z, n = self.lauf({}, T0, ruhig(1000)); self.assertFalse(n)
        z, n = self.lauf(z, T0 + 300, laedt(3000)); self.assertFalse(n)
        z, n = self.lauf(z, T0 + 900, laedt(9000)); self.assertFalse(n, "nie während des Ladens"); self.assertEqual(z["stoer"]["fehl"], 8000)
        z, n = self.lauf(z, T0 + 1200, ruhig(9500)); self.assertTrue(n)
        z, n = self.lauf(z, T0 + 1500, None, False); self.assertNotIn("stoer", z); self.assertEqual((z["letzte"]["fehl"], z["letzte"]["neustarts"]), (8500, 1))

    def test_grenzen(self):
        z, zahl = {}, 0
        for i in range(12 * 8):                                    # 8 Std. Störung, alle 5 Min.
            z, n = self.lauf(z, T0 + i * 300, {"laedt": False, "eto": 1}); zahl += n
        self.assertEqual(zahl, 3)
        for i in range(12):                                        # Wallbox aus: kein Neustart
            z2, n = self.lauf({} if i == 0 else z2, T0 + i * 300, None); self.assertFalse(n)
        self.assertEqual(z2["stoer"]["art"], "netz")
        self.assertNotIn("stoer", W.schritt({}, (T0 - 200, "x"), None, T0)[0])

    def test_umbuchen(self):
        z = leer(); r = z["q"]["2026-01-12"] = [None] * 96
        for i in range(40, 50):
            h = 2600.0 if 42 <= i < 47 else 80.0
            r[i] = [30.0, h, 0.0, h - 30, 0, 0, 0, 30.0, 0.0, h - 30, 0.0, 0.0, 0.0, 900.0]
        vor = C.tagessumme(r); von, bis = T0 - 5, T0 + 9000
        self.assertEqual(C.umbuchen(z, von, bis, 99000), 0)                    # mehr als verbraucht: nichts tun
        self.assertEqual(C.umbuchen(z, von, bis, 12500), 12500); n = C.tagessumme(r)
        self.assertAlmostEqual(n[2], 12500, 3); self.assertAlmostEqual(n[1] + n[2], vor[1], 3); self.assertAlmostEqual(n[12], 12500, 3); self.assertAlmostEqual(n[7], vor[7], 3)
        self.assertAlmostEqual(r[40][1], 80); self.assertAlmostEqual(r[43][1], 100, 3); self.assertEqual(n[3], vor[3])
        self.assertEqual(C.umbuchen(z, von, bis, 12500), 0, "nur einmal")

    def test_protokollzeile_und_datei(self):
        m = W.MUSTER.search("1798608960.123 evcc evcc[1537]: [lp-1  ] ERROR 2026/12/30 06:36:00 charger status: unexpected status: 404 (Not Found) GET http://192.168.0.9/status")
        self.assertEqual(m.group(1), "192.168.0.9")
        self.assertTrue(W.MUSTER.search('1 x: charger status: Get "http://192.168.0.9/api/status?filter=alw": context deadline exceeded'))
        self.assertIsNone(W.wallbox_lesen("8.8.8.8"))
        with tempfile.TemporaryDirectory() as o:
            C.WACHE = Path(o) / "stand.json"; self.assertNotIn("wallbox", C.datei_bauen(leer(), None, T0)["data"])
            z, _ = self.lauf({}, T0, {"laedt": False, "eto": 1}); C.WACHE.write_text(json.dumps(z))
            self.assertEqual(C.datei_bauen(leer(), None, T0 + 60)["data"]["wallbox"]["stoer"]["seit"], int(T0 * 1000))
            self.assertNotIn("wallbox", C.datei_bauen(leer(), None, T0 + 4000)["data"])


unittest.main()
