import pathlib
import tempfile
import unittest

from accessibility_devkit.cli import execute


class ErrorOutputTests(unittest.TestCase):
    def test_writes_control_characters_in_an_error_as_escapes(self):
        code, stdout, stderr = execute(["\x1b[2J"])
        self.assertEqual(code, 2)
        self.assertEqual(stdout, "")
        self.assertIn("\\u001b[2J", stderr)
        self.assertNotIn("\x1b", stderr)

    def test_an_oversized_number_is_an_input_error(self):
        with tempfile.TemporaryDirectory() as directory:
            path = pathlib.Path(directory) / "policy.json"
            path.write_text('{"limitMs":1' + "0" * 400 + "}")
            code, _, stderr = execute(["timing", str(path)])
        self.assertEqual(code, 2)
        self.assertIn("limitMs must be a finite, non-negative number.", stderr)


class FileReadingTests(unittest.TestCase):
    def test_line_endings_reach_the_scanner_unchanged(self):
        with tempfile.TemporaryDirectory() as directory:
            path = pathlib.Path(directory) / "page.html"
            path.write_bytes(b'<html lang="en"><title>Page</title>\r\n<p>\xff</p><img src="x"></html>')
            code, stdout, _ = execute(["scan", str(path)])
        self.assertEqual(code, 1)
        self.assertIn("line 2, column 9", stdout)


if __name__ == "__main__":
    unittest.main()
