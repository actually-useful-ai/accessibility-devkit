import unittest

from accessibility_devkit.core import (
    analyze_readable_text,
    assess_time_limit,
    exceeds_flash_frequency_limit,
    get_contrast_ratio,
    meets_contrast_threshold,
)


class CoreTests(unittest.TestCase):
    def test_contrast_and_invalid_colors(self):
        self.assertAlmostEqual(get_contrast_ratio("#fff", "#000000"), 21, places=10)
        self.assertTrue(meets_contrast_threshold("#777", "#fff", "AA", "large"))
        with self.assertRaisesRegex(ValueError, "hex color"):
            get_contrast_ratio("red", "#fff")

    def test_readability_is_explicitly_english_specific(self):
        result = analyze_readable_text("We can help. Ask us any time.")
        self.assertEqual(result["language"], "en")
        self.assertEqual(result["method"], "english-heuristic")

    def test_flash_frequency_boundary(self):
        self.assertFalse(exceeds_flash_frequency_limit(3))
        self.assertTrue(exceeds_flash_frequency_limit(3.01))

    def test_timing_boundaries(self):
        self.assertEqual(assess_time_limit({"adjustmentMultiplier": 9.999})["status"], "fails")
        self.assertEqual(assess_time_limit({"adjustmentMultiplier": 10})["status"], "passes")
        self.assertEqual(
            assess_time_limit({"warningDurationMs": 19_999, "extensionCount": 10})["status"],
            "fails",
        )
        self.assertEqual(
            assess_time_limit({"warningDurationMs": 20_000, "extensionCount": 9})["status"],
            "fails",
        )
        self.assertEqual(
            assess_time_limit({"warningDurationMs": 20_000, "extensionCount": 10})["status"],
            "passes",
        )

    def test_no_passing_color_raises_instead_of_returning_a_failing_one(self):
        from accessibility_devkit.core import find_nearest_passing_color

        with self.assertRaises(ValueError):
            find_nearest_passing_color("#777777", "#777777", "AAA")
        self.assertEqual(find_nearest_passing_color("#777777", "#777777", "AA"), "#050505")

    def test_exception_does_not_override_a_passing_alternative(self):
        self.assertEqual(assess_time_limit({"essential": True})["status"], "manual")
        result = assess_time_limit({"essential": True, "canDisable": True})
        self.assertEqual((result["status"], result["satisfiedBy"]), ("passes", "disabled"))

    def test_time_limit_longer_than_twenty_hours_is_exempt(self):
        twenty_hours = 20 * 60 * 60 * 1000
        self.assertEqual(assess_time_limit({"limitMs": twenty_hours + 1})["satisfiedBy"], "over-20-hours")
        self.assertEqual(assess_time_limit({"limitMs": twenty_hours})["status"], "fails")


class SentenceTests(unittest.TestCase):
    def test_counts_a_sentence_that_ends_inside_a_quote(self):
        self.assertEqual(analyze_readable_text('He said "stop." Then he left.')["sentences"], 2)
        self.assertEqual(analyze_readable_text("It works (mostly.) Try it.")["sentences"], 2)
        self.assertEqual(analyze_readable_text("Dr. Smith paid 3.14 dollars. Then he left.")["sentences"], 2)
        self.assertEqual(analyze_readable_text("Use e.g. short words. Keep it clear.")["sentences"], 2)


class TimeLimitInputTests(unittest.TestCase):
    def test_refuses_flags_that_are_not_true_or_false(self):
        with self.assertRaises(TypeError):
            assess_time_limit({"canDisable": "false"})
        with self.assertRaises(TypeError):
            assess_time_limit(None)
        with self.assertRaises(ValueError):
            assess_time_limit({"limitMs": True, "canDisable": True})
        self.assertEqual(assess_time_limit({"limitMs": None, "canDisable": True})["status"], "passes")

    def test_treats_null_numbers_as_absent(self):
        for name in ("adjustmentMultiplier", "warningDurationMs", "extensionCount"):
            self.assertEqual(assess_time_limit({name: None})["status"], "fails")

    def test_refuses_an_integer_too_large_to_be_finite(self):
        with self.assertRaises(ValueError):
            assess_time_limit({"limitMs": 10**400})

    def test_a_long_run_of_stops_is_split_in_linear_time(self):
        import time

        def measure(length):
            started = time.perf_counter()
            self.assertEqual(analyze_readable_text("!" * length + "x")["sentences"], 1)
            return time.perf_counter() - started

        base = min(measure(20_000), measure(20_000))
        scaled = min(measure(80_000), measure(80_000))
        self.assertLess(scaled, base * 9 + 0.05)


if __name__ == "__main__":
    unittest.main()
