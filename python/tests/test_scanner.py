import json
import pathlib
import subprocess
import sys
import tempfile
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

    def test_manual_checks_do_not_fail_cli(self):
        with tempfile.TemporaryDirectory() as directory:
            path = pathlib.Path(directory) / "manual-only.html"
            path.write_text('<html lang="en"><main><img src="dot.png" alt=""></main></html>')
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
        report = scan_source(f'<html lang="en"><body>{body}</body></html>', target="page.html")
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
            '<html lang="en"><body><!--\n\n-->\n<img src="x.png"></body></html>',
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
            '<html lang="en"><body><p id="a">One</p><p id="a">Two</p></body></html>',
            target="p.html",
        )["findings"]
        self.assertEqual(len(unused), 1)
        self.assertEqual(
            (unused[0]["classification"], unused[0]["severity"], unused[0]["wcag"]),
            ("advisory", "warning", []),
        )
        used = scan_source(
            '<html lang="en"><body><label for="a">Name</label><input id="a"><p id="a">Two</p></body></html>',
            target="p.html",
        )["findings"]
        self.assertEqual(
            (used[0]["classification"], used[0]["severity"], used[0]["wcag"]),
            ("normative", "error", ["1.3.1", "4.1.2"]),
        )

    def test_scan_of_several_files_names_each_file(self):
        with tempfile.TemporaryDirectory() as directory:
            paths = []
            for name in ("first", "second"):
                path = pathlib.Path(directory, f"{name}.html")
                path.write_text(f'<html lang="en"><main><img src="{name}.png"></main></html>')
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
            path.write_text('<html lang="en"><main><p>Text</p></main></html>')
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
