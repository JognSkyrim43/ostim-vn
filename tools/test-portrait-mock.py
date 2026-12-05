"""Test the Python mock routes with the same portrait fixture as Studio and the Node picker."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location("ui_serve", Path(__file__).with_name("ui-serve.py"))
server = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server)


class Request(server.Handler):
    def __init__(self, path):
        self.path = path

    def send_json(self, data, status=200):
        return status, data


class PortraitMockTest(unittest.TestCase):
    def test_routes(self):
        fixture = server.PORTRAIT_FIXTURE
        cid = "Skyrim.esm|0A2C8E"
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            future = root / "scripts" / "future"
            future.mkdir(parents=True)
            (future / "pack.json").write_text(json.dumps(fixture["futureManifest"]), encoding="utf-8")
            (future / "story.json").write_text('{"future-story": {}}', encoding="utf-8")
            portrait_root = root / "portraits"
            malformed = portrait_root / "malformed"
            malformed.mkdir(parents=True)
            (malformed / "pack.json").write_text(json.dumps(fixture["packs"]["mock-whiterun"]["manifest"]), encoding="utf-8")
            settings = root / "portraits.json"
            settings.write_text(json.dumps({"playingStory": fixture["story"]}), encoding="utf-8")
            with patch.multiple(server, SCRIPT_DIRS=[future.parent], PACK_ROOTS=[portrait_root],
                                PORTRAITS=portrait_root, SETTINGS=settings):
                status, rows = Request("/api/portraits?id=" + cid).route("GET")
                self.assertEqual(status, 200)
                keys = {"pack", "editable", "priority", "role", "sex", "story"}
                actual = sorted(({k: row[k] for k in keys if k in row} for row in rows), key=lambda row: row["pack"])
                self.assertEqual(actual, fixture["lydiaPortraits"])
                _, packs = Request("/api/packs").route("GET")
                self.assertIs(next(p for p in packs if p["id"] == "malformed")["editable"], False)
                self.assertNotIn("future-story", server.all_scripts())
                for method in ("PUT", "DELETE"):
                    status, reply = Request("/api/portrait?pack=malformed&id=" + cid + "&emotion=default").route(method)
                    self.assertEqual(status, 400)
                    self.assertIn("read-only", reply["error"])
                _, idle = Request("/api/portrait-settings").route("GET")
                self.assertNotIn("playingStory", idle)
                _, with_playing = Request("/api/portrait-settings?playing=1").route("GET")
                self.assertIn("playingStory", with_playing)
                self.assertIsNone(with_playing["playingStory"])

                # The same manifest starts supplying links once its minimum API is supported.
                manifest = dict(fixture["futureManifest"], api=server.API_VERSION)
                (future / "pack.json").write_text(json.dumps(manifest), encoding="utf-8")
                self.assertEqual(server.all_scripts()["future-story"]["portraitPacks"], ["mock-whiterun"])
                self.assertEqual(server.portrait_stories()["mock-whiterun"], manifest["name"])


if __name__ == "__main__":
    unittest.main()
