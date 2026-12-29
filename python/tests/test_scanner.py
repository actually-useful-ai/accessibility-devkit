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


    def test_tokenizer_aware_masking(self):
        self.assertEqual(self._document_rules('<div data-x="<script>"><img src="real.png"></div><script></script>', fragment=True), ['image-alt-missing'])
        self.assertEqual(self._document_rules("<div data-x='<style>'><img src='real.png'></div><style></style>", fragment=True), ['image-alt-missing'])
        self.assertEqual(self._document_rules('<div data-x="<!--"><img src="real.png"></div><!-- done -->', fragment=True), ['image-alt-missing'])
        self.assertEqual(self._document_rules('<button data-x="</button>"></button><script>"<button></button>"</script>', fragment=True), ['button-name'])
        self.assertEqual(self._document_rules('<button><script aria-label="Save">Save</script></button>', fragment=True), ['button-name'])

    def test_textarea_and_title_text(self):
        self.assertEqual(self._document_rules('<textarea aria-label="HTML example"><img src="x"><button></button></textarea>', fragment=True), [])
        self.assertEqual(self._document_rules('<textarea><img src="x"><button></button></textarea>', fragment=True), ['form-label'])
        self.assertEqual(self._document_rules('<label><textarea>Default text</textarea></label>', fragment=True), ['form-label'])
        self.assertEqual(self._document_rules('<label>Example<textarea><button></button></textarea></label>', fragment=True), [])
        self.assertEqual(self._document_rules('<title><img src="x"><button></button></title>', fragment=True), [])
        self.assertEqual(self._document_rules('<textarea aria-label="Example"><script></textarea><img src="real.png"><script></script>', fragment=True), ['image-alt-missing'])

    def test_hidden_subtrees(self):
        self.assertEqual(self._document_rules('<div hidden><button></button><input><img src="x"><a href="/go"></a><h1></h1><iframe></iframe></div>', fragment=True), [])
        self.assertEqual(self._document_rules('<button hidden></button><input hidden><img hidden src="x">', fragment=True), [])
        self.assertEqual(self._document_rules('<div hidden><div hidden><input></div><button></button></div><button></button>', fragment=True), ['button-name'])
        self.assertEqual(self._document_rules('<div hidden><span id="n">Name</span><input id="f"><i id="d"></i></div><button aria-labelledby="n"></button><label for="f">Name</label><p id="f"></p><p aria-describedby="d"></p><i id="d"></i>', fragment=True), ['duplicate-id', 'duplicate-id'])
        self.assertEqual(self._document_rules('<div hidden><span id="d"></span></div><span id="d"></span>', fragment=True), ['duplicate-id'])

    def test_aria_hidden_descendant_names(self):
        self.assertEqual(self._document_rules('<button><span aria-hidden="true">Save</span></button>', fragment=True), ['button-name'])
        self.assertEqual(self._document_rules('<a href="/go"><span aria-hidden="true">Save</span></a>', fragment=True), ['link-purpose'])
        self.assertEqual(self._document_rules('<h1><span aria-hidden="true">Save</span></h1>', fragment=True), ['empty-heading'])
        self.assertEqual(self._document_rules('<button><span aria-hidden="true"><img alt="Save" src="x"><span aria-label="Save"></span></span></button>', fragment=True), ['button-name'])
        self.assertEqual(self._document_rules('<button>Save<span aria-hidden="true">decoration</span></button>', fragment=True), [])
        self.assertEqual(self._document_rules('<button><span hidden>Save</span></button>', fragment=True), ['button-name'])
        self.assertEqual(self._document_rules('<a href="/go">Read<span aria-hidden="true">this</span>more</a>', fragment=True), ['link-purpose'])

    def test_aria_hidden_ancestor_focus(self):
        self.assertEqual(self._document_rules('<div aria-hidden="true"><button>Save</button><a href="/go">Go</a><input aria-label="Name"><div tabindex="0"></div></div>', fragment=True), ['aria-hidden-focus', 'aria-hidden-focus', 'aria-hidden-focus', 'aria-hidden-focus'])
        self.assertEqual(self._document_rules('<div aria-hidden="true"><div aria-hidden="false"><button>Save</button></div></div>', fragment=True), ['aria-hidden-focus'])
        self.assertEqual(self._document_rules('<div aria-hidden="true"><button disabled>Save</button><div tabindex="-1"></div><input type="hidden"></div><button>Save</button>', fragment=True), [])
        self.assertEqual(self._document_rules('<div hidden aria-hidden="true"><button>Save</button></div>', fragment=True), [])

    def test_nonempty_referenced_names(self):
        self.assertEqual(self._document_rules('<span id="n"></span><button aria-labelledby="n"></button>', fragment=True), ['button-name'])
        self.assertEqual(self._document_rules('<span id="n">&#32;</span><button aria-labelledby="missing n"></button><input aria-labelledby="n"><a href="/go" aria-labelledby="n"></a><h1 aria-labelledby="n"></h1>', fragment=True), ['form-label', 'link-purpose', 'button-name', 'empty-heading'])
        self.assertEqual(self._document_rules('<span id="n">Name</span><button aria-labelledby="n"></button>', fragment=True), [])
        self.assertEqual(self._document_rules('<span id="n" aria-label="Name"></span><button aria-labelledby="n"></button>', fragment=True), [])
        self.assertEqual(self._document_rules('<img id="n" src="x" alt="Name"><button aria-labelledby="n"></button>', fragment=True), [])
        self.assertEqual(self._document_rules('<span id="n"><img src="x" alt="Name"></span><button aria-labelledby="n"></button>', fragment=True), [])
        self.assertEqual(self._document_rules('<span hidden id="n"><span hidden>Name</span></span><button aria-labelledby="n"></button>', fragment=True), [])
        self.assertEqual(self._document_rules('<div aria-hidden="true"><span id="n">Name</span></div><button aria-labelledby="n"></button>', fragment=True), [])
        self.assertEqual(self._document_rules('<span id="a" aria-labelledby="b"></span><span id="b" aria-labelledby="a"></span><button aria-labelledby="a"></button><button aria-labelledby="b"></button>', fragment=True), ['button-name', 'button-name'])
        self.assertEqual(self._document_rules('<span id="a" aria-labelledby="b"></span><span id="b" aria-labelledby="a c"></span><span id="c" aria-label="Save"></span><button aria-labelledby="a"></button><button aria-labelledby="b"></button>', fragment=True), ['button-name', 'button-name'])
        self.assertEqual(self._document_rules('<button id="self" aria-labelledby="self"></button>', fragment=True), ['button-name'])
        self.assertEqual(self._document_rules('<button id="self" aria-labelledby="self">Save</button>', fragment=True), [])

    def test_button_labels(self):
        self.assertEqual(self._document_rules('<label for="b">Save</label><button id="b"></button>', fragment=True), [])
        self.assertEqual(self._document_rules('<label>Save<button></button></label>', fragment=True), [])
        self.assertEqual(self._document_rules('<label><span>Save</span><span><button></button></span></label>', fragment=True), [])
        self.assertEqual(self._document_rules('<label>Save<button></button><button></button></label>', fragment=True), ['button-name'])
        self.assertEqual(self._document_rules('<label for="b"><img src="x" alt="Save"></label><button id="b"></button>', fragment=True), [])
        self.assertEqual(self._document_rules('<label for="b"></label><button id="b"></button>', fragment=True), ['button-name'])
        self.assertEqual(self._document_rules('<label><span aria-hidden="true">Save</span><button></button></label>', fragment=True), ['button-name'])

    def test_empty_area_alternatives(self):
        self.assertEqual(self._document_rules('<area href="/go" alt="">', fragment=True), ['image-alt-missing'])
        self.assertEqual(self._document_rules('<area href="/go" alt="&#32;&nbsp;">', fragment=True), ['image-alt-missing'])
        self.assertEqual(self._document_rules('<area href="/go" alt="" aria-label="Go">', fragment=True), [])
        self.assertEqual(self._document_rules('<area href="/go" alt="Go"><area alt=""><img src="x" alt="">', fragment=True), [])
        self.assertEqual(self._document_rules('<input type="image" src="x" alt="">', fragment=True), ['image-alt-missing'])

    def test_character_references(self):
        self.assertEqual(self._document_rules('<label for="a&#98;">Name</label><input id="ab">', fragment=True), [])
        self.assertEqual(self._document_rules('<label for="ab">Name</label><input id="a&#x62;">', fragment=True), [])
        self.assertEqual(self._document_rules('<button>&#32;</button><button>&nbsp;</button><button>&#x20;</button>', fragment=True), ['button-name', 'button-name', 'button-name'])
        self.assertEqual(self._document_rules('<button aria-label="&nbsp;"></button><span id="n">&#xA0;</span><button aria-labelledby="n"></button>', fragment=True), ['button-name', 'button-name'])
        self.assertEqual(self._document_rules('<span id="a&amp;b">Name</span><button aria-labelledby="a&#38;b"></button>', fragment=True), [])
        self.assertEqual(self._document_rules('<i id="ab"></i><i id="a&#98;"></i><p aria-describedby="a&#x62;"></p>', fragment=True), ['duplicate-id'])
        self.assertEqual(self._document_rules('<button>&lt;img&gt;&amp;&quot;&apos;</button><button>&unknown;</button>', fragment=True), [])
        self.assertEqual(self._document_rules('<button>&#0;&#xD800;&#1114112;</button>', fragment=True), [])
        self.assertEqual(self._document_rules('<span id="😀">Name</span><button aria-labelledby="&#x1f600;"></button>', fragment=True), [])
        self.assertEqual(self._document_rules('<button>&#133;</button><button>&#65279;</button>', fragment=True), ['button-name'])

    def test_grandfathered_languages_and_extension_subtags(self):
        for lang in ['art-lojban', 'cel-gaulish', 'en-GB-oed', 'i-ami', 'i-bnn', 'i-default', 'i-enochian', 'i-hak', 'i-klingon', 'i-lux', 'i-mingo', 'i-navajo', 'i-pwn', 'i-tao', 'i-tay', 'i-tsu', 'no-bok', 'no-nyn', 'sgn-BE-FR', 'sgn-BE-NL', 'sgn-CH-DE', 'zh-guoyu', 'zh-hakka', 'zh-min', 'zh-min-nan', 'zh-xiang', 'en-u-ca-gregory', 'en-x-a', '{{locale}}']:
            self.assertEqual(self._document_rules(f'<html lang="{lang}"><title>Page</title></html>'), [], lang)
        for lang in ['en-u', 'en-a', 'en-x', 'en-u-x-private', 'en-u-ca-a']:
            self.assertEqual(self._document_rules(f'<html lang="{lang}"><title>Page</title></html>'), ['document-language-invalid'], lang)

    def test_raw_text_titles_and_original_unicode_locations(self):
        self.assertEqual(self._document_rules('<html lang="en"><title><img src="x"><button></button></title></html>'), [])
        self.assertEqual(self._document_rules('<html lang="en"><title>&#32;&nbsp;</title></html>'), ['document-title'])
        report = scan_source('😀<div data-x="<script>"><img src="real.png"></div><script>😀</script>\n😀<button aria-label="&#32;"></button>', target='page.html', fragment=True)
        self.assertEqual([finding['location'] for finding in report['findings']], [
            {'line': 1, 'column': 25, 'excerpt': '<img src="real.png">'},
            {'line': 2, 'column': 2, 'excerpt': '<button aria-label="&#32;">'},
        ])
        link = '<a href="/go"><span aria-hidden="true">😀Save</span></a><!--original-->'
        self.assertEqual(scan_source(link, target='page.html', fragment=True)['findings'][0]['location']['excerpt'], link)

    def test_deep_text_and_shared_cyclic_references(self):
        chain = ''.join(f'<span id="n{at}" aria-labelledby="n{(at + 1) % 4000}"></span>' for at in range(4000))
        controls = '<button aria-labelledby="n0"></button>' * 1000
        self.assertEqual(len(self._document_rules(chain + controls, fragment=True)), 1000)
        self.assertEqual(len(self._document_rules(chain.replace('id="n3999"', 'id="n3999" aria-label="Save"') + controls, fragment=True)), 1000)
        self.assertEqual(self._document_rules(chain.replace('id="n0"', 'id="n0" aria-label="Save"') + controls, fragment=True), [])
        self.assertEqual(self._document_rules('<button>' + '<span>' * 4000 + 'Save' + '</span>' * 4000 + '</button>', fragment=True), [])


class StaticParserEdgesTests(unittest.TestCase):
    def rules(self, source):
        return [finding["ruleId"] for finding in scan_source(source, target="page.html", fragment=True)["findings"]]

    def test_unbounded_tabindex_integers(self):
        for value in ['1' * 5000, '+' + '1' * 5000, '\ufeff+01x', '1x', '1.5']:
            with self.subTest(value=value[:20]):
                self.assertEqual(self.rules(f'<div tabindex="{value}"></div>'), ['focus-positive-tabindex'])
        for value in ['-' + '1' * 5000, '0' * 5000, '-0', '+0', '0x10', '', '+ 1', 'x1', '١', '\u00851']:
            with self.subTest(value=value[:20]):
                self.assertEqual(self.rules(f'<div tabindex="{value}"></div>'), [])
        for value in ['0' * 5000, '-0', '+0', '\ufeff0']:
            with self.subTest(value=value[:20]):
                self.assertEqual(self.rules(f'<div aria-hidden="true" tabindex="{value}"></div>'), ['aria-hidden-focus'])
        for value in ['-' + '1' * 5000, '\u00850', '١']:
            with self.subTest(value=value[:20]):
                self.assertEqual(self.rules(f'<div aria-hidden="true" tabindex="{value}"></div>'), [])

    def test_nested_templates_are_inert(self):
        self.assertEqual(self.rules('<button><template>Go</template></button>'), ['button-name'])
        self.assertEqual(self.rules('<template><img></template>'), [])
        self.assertEqual(self.rules('<button><template><template><img alt="Go"></template>Go</template></button>'), ['button-name'])
        self.assertEqual(self.rules('<template><span id="a">Go</span><template><span id="a"></span></template></template><span id="a"></span><button aria-labelledby="a"></button>'), ['button-name'])
        self.assertEqual(self.rules('<button><template aria-label="Go"><button>Go</button></template></button>'), ['button-name'])
        self.assertEqual(self.rules('<div hidden><template></div><img></template><img></div><img>'), ['image-alt-missing'])
        self.assertEqual(self.rules('<label><template>Go<input></template><input></label>'), ['form-label'])
        self.assertEqual(self.rules('<p hidden><template><div></div></template><img>'), [])

    def test_block_starts_close_paragraphs(self):
        blocks = 'address article aside blockquote details div dl fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr main menu nav ol p pre section table ul'.split()
        for block in blocks:
            for hidden in ['hidden', 'aria-hidden="true"']:
                with self.subTest(block=block, hidden=hidden):
                    self.assertEqual(self.rules(f'<p {hidden}>Hidden<{block}>Text<img></{block}>'), ['image-alt-missing'])
                    self.assertEqual(self.rules(f'<p {hidden}><span>Hidden<{block}>Text<img></{block}>'), ['image-alt-missing'])
            with self.subTest(block=block):
                self.assertEqual([rule for rule in self.rules(f'<p id="n"><{block}>Go</{block}><button aria-labelledby="n"></button>') if rule == 'button-name'], ['button-name'])
        self.assertEqual(self.rules('<p aria-hidden="true">Hidden<div><button>Go</button></div>'), [])

    def test_references_do_not_follow_labelledby(self):
        prefix = '<span id="a" aria-labelledby="b"></span><span id="b">Go</span>'
        self.assertEqual(self.rules(prefix + '<button aria-labelledby="a"></button>'), ['button-name'])
        self.assertEqual(self.rules(prefix.replace('id="a"', 'id="a" aria-label="Go"') + '<button aria-labelledby="a"></button>'), [])
        self.assertEqual(self.rules('<span id="a" aria-labelledby="b">Go</span><span id="b"></span><button aria-labelledby="a"></button>'), [])
        self.assertEqual(self.rules(prefix + '<div id="c"><span aria-labelledby="b"></span></div><button aria-labelledby="c"></button>'), ['button-name'])

    def test_directly_referenced_hidden_text(self):
        for hidden in ['hidden', 'aria-hidden="true"']:
            self.assertEqual(self.rules(f'<span id="h" {hidden}>Go</span><button aria-labelledby="h"></button>'), [])

    def test_quotes_in_unquoted_values(self):
        for value in ["it's", 'it"s', "it='s", 'it="s']:
            with self.subTest(value=value):
                self.assertEqual(self.rules(f'<div data-x={value}></div><img>'), ['image-alt-missing'])
        self.assertEqual(self.rules('<div data-x = "<img>"></div><img>'), ['image-alt-missing'])
        self.assertEqual(self.rules("<div data-x = '<img>'></div><img>"), ['image-alt-missing'])

    def test_raw_text_end_tag_delimiters(self):
        for name in ['script', 'style', 'textarea', 'title']:
            for suffix in [' foo', '/', '\tfoo', '\nfoo', '\ffoo', '\rfoo']:
                with self.subTest(name=name, suffix=suffix):
                    self.assertEqual(self.rules(f'<{name} aria-label="Example"></{name}{suffix}><img>'), ['image-alt-missing'])
            self.assertEqual(self.rules(f'<{name} aria-label="Example"></{name}x><img></{name}>'), [])
            self.assertEqual(self.rules(f'<{name} aria-label="Example"></{name}\u0085><img></{name}>'), [])
            self.assertEqual(self.rules(f'<{name} aria-label="Example"></{name}\ufeff><img></{name}>'), [])

    def test_first_duplicate_attribute_wins(self):
        self.assertEqual(self.rules('<button aria-label="" aria-label="Go"></button>'), ['button-name'])
        self.assertEqual(self.rules('<button ARIA-LABEL="" aria-label="Go"></button>'), ['button-name'])
        self.assertEqual(self.rules('<button aria-label="Go" aria-label=""></button>'), [])
        self.assertEqual(self.rules('<span id="a" id="b">Go</span><button aria-labelledby="b"></button>'), ['button-name'])

    def test_html_ascii_whitespace_tokenizing(self):
        for space in ['\u0085', '\u00a0', '\u2028', '\ufeff', '\u3000', '\v']:
            with self.subTest(space=space):
                self.assertEqual(self.rules(f'<input {space}aria-label=Go>'), ['form-label'])
                self.assertEqual(self.rules(f'<input data-x=x{space}aria-label=Go>'), ['form-label'])
                self.assertEqual(self.rules(f'<input{space} aria-label=Go>'), [])
        for space in ['\t', '\n', '\f', '\r', ' ']:
            self.assertEqual(self.rules(f'<input{space}aria-label{space}={space}Go>'), [])

    def test_unicode_button_text(self):
        for space in ['\u0085', '\u00a0', '\u2028', '\ufeff', '\u3000']:
            with self.subTest(space=space):
                self.assertEqual(self.rules(f'<button>{space}</button>'), [] if space == '\u0085' else ['button-name'])
                self.assertEqual(self.rules(f'<button>{space}Go{space}</button>'), [])

    def test_foreign_and_html_cdata(self):
        for name in ['svg', 'math']:
            with self.subTest(name=name):
                self.assertEqual(self.rules(f'<{name}><![CDATA[<img>]]></{name}>'), [])
                self.assertEqual(self.rules(f'<button><{name}><g><![CDATA[Go]]></g></{name}></button>'), [])
                self.assertEqual(self.rules(f'<{name}><![CDATA[<img>]]></{name}><img>'), ['image-alt-missing'])
                self.assertEqual(self.rules(f'<{name}><![CDATA[<img>'), [])
                self.assertEqual(self.rules(f'<button><{name}><![CDATA[&#32;]]></{name}></button>'), [])
        self.assertEqual(self.rules('<![CDATA[<img>]]>'), [])
        self.assertEqual(self.rules('<![CDATA[<img><img>]]>'), ['image-alt-missing'])
        self.assertEqual(self.rules('<button><![CDATA[Go]]></button>'), ['button-name'])

    def test_crlf_and_lone_cr_locations(self):
        for newline in ['\r', '\r\n', '\n']:
            with self.subTest(newline=newline):
                report = scan_source(f'<p>{newline}<img>', target='page.html', fragment=True)
                self.assertEqual([finding['location'] for finding in report['findings']], [{'line': 2, 'column': 1, 'excerpt': '<img>'}])
                multiline = scan_source(f'😀{newline}<img{newline}src="x">{newline}😀<img>', target='page.html', fragment=True)
                self.assertEqual([finding['location'] for finding in multiline['findings']], [
                    {'line': 2, 'column': 1, 'excerpt': '<img src="x">'},
                    {'line': 4, 'column': 2, 'excerpt': '<img>'},
                ])


if __name__ == "__main__":
    unittest.main()
