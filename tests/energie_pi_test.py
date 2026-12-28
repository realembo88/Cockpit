"""Prüft den Pi-Dienst cockpit_energie.py: Gas/Wasser über ein nachgestelltes ESPHome-Board, Neustart, Ausfall, eingefrorene evcc-Werte."""
import json, os, sys, threading, time, unittest
from datetime import datetime
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
sys.dont_write_bytecode = True
os.environ["TZ"] = "Europe/Berlin"; time.tzset()
sys.path.insert(0, str(Path(__file__).parent.parent / "energie" / "werkzeug"))
import cockpit_energie as C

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


unittest.main()
