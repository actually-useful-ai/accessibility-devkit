import json
import pathlib
import subprocess
import sys
import tempfile
import time
import unittest

from accessibility_devkit.scanner import scan_source


ROOT = pathlib.Path(__file__).resolve().parents[2]
FIXTURE = ROOT / "spec" / "fixtures" / "static-mixed.html"


class ScannerTests(unittest.TestCase):
    def test_static_rules_and_false_positive_controls(self):
        report = scan_source(FIXTURE.read_text(), target="static-mixed.html")
        findings = {item["ruleId"] for item in report["findings"]}
        manual = {item["ruleId"] for item in report["manualChecks"]}

        self.assertTrue(
            {
                "document-language",
                "duplicate-id",
                "focus-positive-tabindex",
                "form-label",
                "heading-order",
                "image-alt-missing",
            }.issubset(findings)
        )
        self.assertTrue(
            {
                "color-only-communication",
                "contrast-rendered",
                "image-alt-empty-context",
                "landmark-structure",
                "target-size-spacing",
            }.issubset(manual)
        )
        self.assertNotIn("duplicate-banner", findings | manual)
        self.assertNotIn("unnamed-section", findings | manual)
        self.assertNotIn("timing-autoplay", findings | manual)

    def test_cvi_and_switch_profiles_remain_manual(self):
        report = scan_source(FIXTURE.read_text(), target="static-mixed.html", profile="all")
        manual = {item["ruleId"] for item in report["manualChecks"]}
        self.assertIn("cvi-individual-profile", manual)
        self.assertIn("cvi-visual-complexity", manual)
        self.assertIn("switch-control-verification", manual)
        self.assertIn("switch-timing-preferences", manual)

    def test_text_output_escapes_control_characters_and_shows_locations(self):
        with tempfile.TemporaryDirectory() as directory:
            path = pathlib.Path(directory) / "escape.html"
            path.write_text('<html lang="en"><title>Page</title><img src="x" data-a="\x1b[31mred\u202e"></html>')
            completed = subprocess.run(
                [sys.executable, "-m", "accessibility_devkit", "scan", str(path)],
                check=False,
                capture_output=True,
                text=True,
                stdin=subprocess.DEVNULL,
            )
            self.assertIn('line 1, column 36: <img src="x" data-a="\\u001b[31mred\\u202e">', completed.stdout)
            self.assertNotIn("\x1b", completed.stdout)

    def test_manual_checks_do_not_fail_cli(self):
        with tempfile.TemporaryDirectory() as directory:
            path = pathlib.Path(directory) / "manual-only.html"
            path.write_text('<html lang="en"><title>Page</title><main><img src="dot.png" alt=""></main></html>')
            completed = subprocess.run(
                [
                    sys.executable,
                    "-m",
                    "accessibility_devkit",
                    "scan",
                    str(path),
                    "--profile",
                    "all",
                    "--format",
                    "json",
                ],
                check=False,
                capture_output=True,
                text=True,
            )
            report = json.loads(completed.stdout)
            self.assertEqual(completed.returncode, 0)
            self.assertEqual(report["producer"]["runtime"], "python")
            self.assertEqual(report["summary"]["findings"], 0)
            self.assertGreater(report["summary"]["manualChecks"], 0)

    def _rules(self, body):
        report = scan_source(f'<html lang="en"><title>Page</title><body>{body}</body></html>', target="page.html")
        return [finding["ruleId"] for finding in report["findings"]]

    def test_labels_and_names(self):
        self.assertEqual(self._rules('<label>Email <input name="email"></label>'), [])
        self.assertEqual(
            self._rules('<label>Name <input name="a"><input name="b"></label>'), ["form-label"]
        )
        self.assertEqual(self._rules('<label for="q"></label><input id="q">'), ["form-label"])
        self.assertEqual(self._rules('<input aria-labelledby="missing">'), ["form-label"])
        self.assertEqual(self._rules('<input type="image" src="go.png">'), ["image-alt-missing"])
        self.assertEqual(self._rules('<area href="/a">'), ["image-alt-missing"])
        for attribute in (
            'aria-label="Logo"',
            'title="Logo"',
            'role="presentation"',
            'aria-hidden="true"',
        ):
            self.assertEqual(self._rules(f'<img src="x.png" {attribute}>'), [], attribute)
        self.assertEqual(
            self._rules('<img src="x.png" aria-labelledby="missing">'), ["image-alt-missing"]
        )
        self.assertEqual(self._rules('<a href="/"><img src="l.png" alt="Home"></a>'), [])
        self.assertEqual(
            self._rules('<a href="/p" aria-label="Read more about pricing">Read more</a>'), []
        )
        self.assertEqual(self._rules('<a href="/"><img src="l.png" alt=""></a>'), ["link-purpose"])

    def test_comments_scripts_and_quoted_brackets(self):
        self.assertEqual(self._rules('<!-- <img src="old.png"> --><p>Text</p>'), [])
        self.assertEqual(self._rules("<script>const t = '<img src=\"x.png\">';</script>"), [])
        self.assertEqual(self._rules('<img data-rule="a > b" src="x.png" alt="Chart">'), [])
        self.assertEqual(
            self._rules('<!-- <label for="q">Search</label> --><input id="q">'), ["form-label"]
        )
        report = scan_source(
            '<html lang="en"><title>Page</title><body><!--\n\n-->\n<img src="x.png"></body></html>',
            target="page.html",
        )
        self.assertEqual(report["findings"][0]["location"]["line"], 4)

    def test_unclosed_links_and_labels_are_each_judged_once(self):
        self.assertEqual(self._rules('<a href="/a"><a href="/b">Pricing</a>'), ["link-purpose"])
        self.assertEqual(
            self._rules('<label>Name<label>Email</label><input name="a">'), ["form-label"]
        )
        self.assertEqual(len(self._rules('<a href="/x">' * 50 + "</a>")), 50)
        self.assertEqual(
            self._rules('<label><select>Text</label><input name="a"><!-- <p>'), ["form-label"]
        )

    def test_duplicate_id_is_a_failure_only_when_referenced(self):
        unused = scan_source(
            '<html lang="en"><title>Page</title><body><p id="a">One</p><p id="a">Two</p></body></html>',
            target="p.html",
        )["findings"]
        self.assertEqual(len(unused), 1)
        self.assertEqual(
            (unused[0]["classification"], unused[0]["severity"], unused[0]["wcag"]),
            ("advisory", "warning", []),
        )
        used = scan_source(
            '<html lang="en"><title>Page</title><body><label for="a">Name</label><input id="a"><p id="a">Two</p></body></html>',
            target="p.html",
        )["findings"]
        self.assertEqual(
            (used[0]["classification"], used[0]["severity"], used[0]["wcag"]),
            ("normative", "error", ["1.3.1", "4.1.2"]),
        )

    def _document_rules(self, source, fragment=False):
        report = scan_source(source, target="page.html", fragment=fragment)
        return [finding["ruleId"] for finding in report["findings"]]

    def _page(self, body, head="<title>Page</title>"):
        return f'<html lang="en"><head>{head}</head><body>{body}</body></html>'

    def test_title_language_and_fragments(self):
        rules = self._document_rules
        self.assertEqual(rules(self._page("<p>Text</p>", "")), ["document-title"])
        self.assertEqual(rules(self._page("<p>Text</p>", "<title> </title>")), ["document-title"])
        self.assertEqual(rules('<html lang="english_US"><title>Page</title></html>'), ["document-language-invalid"])
        self.assertEqual(rules('<html lang="zh-Hant-TW"><title>Page</title></html>'), [])
        self.assertEqual(rules('<html lang="{{ locale }}"><title>Page</title></html>'), [])
        self.assertEqual(rules("<button>Save</button>"), ["document-language", "document-title"])
        self.assertEqual(rules("<button>Save</button>", fragment=True), [])
        self.assertEqual(rules("<button></button>", fragment=True), ["button-name"])

    def test_buttons_frames_viewport_roles_and_hidden_focus(self):
        rules = lambda body, head="<title>Page</title>": self._document_rules(self._page(body, head))
        self.assertEqual(rules('<button><svg></svg></button><input type="button">'), ["button-name", "button-name"])
        self.assertEqual(
            rules('<button aria-label="Close"><svg></svg></button><button><img src="s.png" alt="Search"></button><input type="button" value="Go">'),
            [],
        )
        self.assertEqual(rules('<iframe src="a.html"></iframe>'), ["frame-title"])
        self.assertEqual(rules('<iframe src="a.html" title="Map"></iframe>'), [])
        viewport = lambda content: rules("", f'<title>Page</title><meta name="viewport" content="{content}">')
        self.assertEqual(viewport("width=device-width, user-scalable=no"), ["meta-viewport"])
        self.assertEqual(viewport("width=device-width, maximum-scale=1.0"), ["meta-viewport"])
        self.assertEqual(viewport("width=device-width, initial-scale=1, maximum-scale=5"), [])
        self.assertEqual(rules('<div role="buton">Go</div>'), ["aria-role-invalid"])
        self.assertEqual(rules('<div role="doc-chapter"></div><div role="{{ role }}"></div><p role="none"></p>'), [])
        self.assertEqual(
            rules('<a href="/a" aria-hidden="true">A</a><div tabindex="0" aria-hidden="true"></div>'),
            ["aria-hidden-focus", "aria-hidden-focus"],
        )
        self.assertEqual(rules('<div tabindex="-1" aria-hidden="true"></div>'), [])

    def test_empty_heading_and_timing_criteria(self):
        report = scan_source(self._page('<h1></h1><h2><img src="l.png" alt="Logo"></h2>'), target="page.html")
        self.assertEqual(
            [(f["ruleId"], f["classification"], f["severity"]) for f in report["findings"]],
            [("empty-heading", "advisory", "warning")],
        )
        report = scan_source(
            self._page('<video autoplay src="v.mp4"></video>', '<title>Page</title><meta http-equiv="refresh" content="30">'),
            target="page.html",
        )
        timing = [check["wcag"] for check in report["manualChecks"] if check["ruleId"] == "timing-media-control"]
        self.assertEqual(timing, [["2.2.1"], ["1.4.2", "2.2.2"]])

    def test_columns_count_characters_and_large_pages_scan_quickly(self):
        report = scan_source(
            '<html lang="en"><title>Page</title>\n<p>\U0001F600\U0001F600 <img src="x.png"></p>\n\n<img src="y.png"></html>',
            target="page.html",
        )
        self.assertEqual(
            [(f["location"]["line"], f["location"]["column"]) for f in report["findings"]],
            [(2, 7), (4, 1)],
        )
        source = '<html lang="en"><title>Page</title>' + '<p><img src="x.png" alt="x"></p>\n' * 40000 + "</html>"
        started = time.perf_counter()
        self.assertEqual(scan_source(source, target="page.html")["findings"], [])
        self.assertLess(time.perf_counter() - started, 10)

    def test_edge_cases_found_in_review(self):
        self.assertEqual(self._rules('<a id="section"></a>'), [])
        self.assertEqual(self._rules('<a href="/x"></a>'), ["link-purpose"])
        self.assertEqual(self._rules('<div tabindex="1x">One</div>'), ["focus-positive-tabindex"])
        self.assertEqual(self._rules('<button style="width:1.2.3px">Save</button>'), [])
        report = scan_source('<html lang="en"><title>P</title><!--\U0001F600--><img src="x"></html>', target="page.html")
        self.assertEqual((report["findings"][0]["location"]["line"], report["findings"][0]["location"]["column"]), (1, 41))
        repeated = scan_source('<html lang="en"><title>P</title><i id="\u00e9"></i><b id="\u00e9"></b></html>', target="page.html")
        self.assertIn('"\u00e9"', repeated["findings"][0]["message"])

    def test_scan_of_several_files_names_each_file(self):
        with tempfile.TemporaryDirectory() as directory:
            paths = []
            for name in ("first", "second"):
                path = pathlib.Path(directory, f"{name}.html")
                path.write_text(f'<html lang="en"><title>Page</title><main><img src="{name}.png"></main></html>')
                paths.append(str(path))
            completed = subprocess.run(
                [sys.executable, "-m", "accessibility_devkit", "scan", *paths, "--format", "json"],
                capture_output=True,
                text=True,
                stdin=subprocess.DEVNULL,
            )
            report = json.loads(completed.stdout)
            self.assertEqual(
                [finding["location"]["excerpt"].split(": ")[0] for finding in report["findings"]],
                paths,
            )

    def test_cli_does_not_wait_for_input_it_was_not_asked_to_read(self):
        with tempfile.TemporaryDirectory() as directory:
            path = pathlib.Path(directory, "page.html")
            path.write_text('<html lang="en"><title>Page</title><main><p>Text</p></main></html>')
            process = subprocess.Popen(
                [sys.executable, "-m", "accessibility_devkit", "scan", str(path), "--format", "json"],
                stdin=subprocess.PIPE,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            try:
                process.wait(timeout=20)
            finally:
                process.stdin.close()
                if process.poll() is None:
                    process.kill()
            self.assertEqual(process.returncode, 0)


if __name__ == "__main__":
    unittest.main()
