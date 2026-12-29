"""Conservative dependency-free HTML source scanner."""

import bisect
import json
import re

from .report import create_report, item


ID_REFERENCE_ATTRIBUTES = ("for", "headers", "aria-labelledby", "aria-describedby", "aria-controls", "aria-owns", "aria-details", "aria-errormessage", "aria-activedescendant")
LABELABLE = ("input", "select", "textarea", "button", "meter", "output", "progress")

# Roles an author may use: WAI-ARIA 1.2, plus the roles added in the 1.3
# draft. Abstract roles are left out because authors must not use them.
# Digital publishing (doc-*) and graphics (graphics-*) roles are matched by prefix.
ARIA_ROLES = frozenset(
    """alert alertdialog application article banner blockquote button caption cell checkbox code
    columnheader combobox comment complementary contentinfo definition deletion dialog directory
    document emphasis feed figure form generic grid gridcell group heading image img insertion link
    list listbox listitem log main mark marquee math menu menubar menuitem menuitemcheckbox
    menuitemradio meter navigation none note option paragraph presentation progressbar radio
    radiogroup region row rowgroup rowheader scrollbar search searchbox sectionfooter sectionheader
    separator slider spinbutton status strong subscript suggestion superscript switch tab table
    tablist tabpanel term textbox time timer toolbar tooltip tree treegrid treeitem""".split()
)


def _css_number(match):
    """The matched number, or NaN for no match or a malformed value such as 1.2.3."""
    try:
        return float(match.group(1)) if match else float("nan")
    except ValueError:
        return float("nan")


def _is_templated(value):
    """A value a template engine fills in later cannot be judged from source."""
    return bool(re.search(r"[{}<>$%]", value))
ATTR_PATTERN = re.compile(r"([^\t\n\f\r =/>]+)(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:\"([^\"]*)\"|'([^']*)'|([^\t\n\f\r >]+)))?")


# Use the same whitespace characters as the other runtime, including decoded text.
WHITESPACE = " \t\n\r\v\f\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
SPACE_PATTERN = re.compile("[" + WHITESPACE + "]+")
REFERENCE_PATTERN = re.compile(r"&(#(?:[xX][0-9a-fA-F]+|[0-9]+)|amp|lt|gt|quot|apos|nbsp);")
NAMED_REFERENCES = {"amp": "&", "lt": "<", "gt": ">", "quot": '\"', "apos": "'", "nbsp": "\u00a0"}


def _trim(value):
    return value.strip(WHITESPACE)


def _words(value):
    return SPACE_PATTERN.split(_trim(value)) if _trim(value) else []


def _tabindex_sign(value):
    """Classify the leading ASCII integer using the same whitespace as parseInt."""
    leading = re.match(r"([+-]?)([0-9]+)", _trim(value))
    if not leading:
        return None
    if not leading.group(2).lstrip("0"):
        return 0
    return -1 if leading.group(1) == "-" else 1


def _decode_references(value):
    """Keep the same small character-reference vocabulary in both runtimes."""
    def decode(match):
        reference = match.group(1)
        if not reference.startswith("#"):
            return NAMED_REFERENCES[reference]
        hexadecimal = reference[1].lower() == "x"
        digits = reference[2 if hexadecimal else 1:].lstrip("0") or "0"
        code = int(digits, 16 if hexadecimal else 10) if len(digits) <= (6 if hexadecimal else 7) else 0
        return chr(code) if 0 < code <= 0x10ffff and not 0xd800 <= code <= 0xdfff else "\ufffd"
    return REFERENCE_PATTERN.sub(decode, value)


def _attributes(raw):
    attributes = {}
    for match in ATTR_PATTERN.finditer(raw):
        name = match.group(1).lower()
        if name not in attributes:
            attributes[name] = _decode_references(next((value for value in match.groups()[1:] if value is not None), ""))
    return attributes


# Line starts for the source being scanned, computed once. Counting newlines
# from the top for every tag made a large page take seconds.
_line_index = {"source": "", "starts": [0]}


def _line_starts(source):
    if _line_index["source"] is not source:
        starts = [0]
        for match in re.finditer(r"\r\n|[\r\n]", source):
            starts.append(match.end())
        _line_index["source"] = source
        _line_index["starts"] = starts
    return _line_index["starts"]


def _location(source, index, excerpt):
    starts = _line_starts(source)
    line = bisect.bisect_right(starts, index) - 1
    return {
        "line": line + 1,
        "column": index - starts[line] + 1,
        "excerpt": _trim(SPACE_PATTERN.sub(" ", excerpt))[:160],
    }


# Only emptiness and a few short generic link names matter. Bounded summaries
# prevent deeply nested elements from copying the same text over and over.
def _short_text(before, after):
    return _trim(SPACE_PATTERN.sub(" ", before + " " + after))[:32]


VOID_ELEMENTS = frozenset("area base br col embed hr img input link meta param source track wbr frame".split())
SEPARATE_ELEMENTS = frozenset("a label button table h1 h2 h3 h4 h5 h6".split())
CLOSES_PARAGRAPH = frozenset("address article aside blockquote details div dl fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr main menu nav ol p pre section table ul".split())
HTML_SPACE = "\t\n\f\r "
RAW_TEXT = frozenset(("script", "style", "textarea", "title"))
OPENER = re.compile(r"<([/]?)([a-zA-Z][^\t\n\f\r />]*)")
CLOSERS = {name: re.compile(rf"</{name}(?=[\t\n\f\r />])", re.IGNORECASE | re.ASCII) for name in RAW_TEXT}


def _labelable(tag):
    return tag["name"] in LABELABLE and not (tag["name"] == "input" and tag["attributes"].get("type", "").lower() == "hidden")


def _tags(source):
    """Read each tag once, including quoted values, before recognizing raw text.

    Stack positions are indexed by name; unmatched closing tags never search the
    whole stack. Text summaries are folded into the parent once when a tag ends.
    """
    tags, stack, positions = [], [], {}

    def add_text(text, references=True):
        if not stack or stack[-1]["inert"]:
            return
        tag = stack[-1]
        decoded = _trim(SPACE_PATTERN.sub(" ", _decode_references(text) if references else text))
        tag["text"] = _short_text(tag["text"], decoded)
        tag["allText"] = tag["allText"] or bool(decoded)
        tag["labelText"] = tag["labelText"] or bool(decoded)

    def finish(end, closed):
        tag = stack.pop()
        positions[tag["name"]].pop()
        tag["closeEnd"] = end
        parent = tag["parent"]
        if parent is None or tag["inert"] or tag["name"] in ("script", "style"):
            return
        attrs = tag["attributes"]
        own_alternative = _trim(attrs.get("aria-label", "")) or _trim(attrs.get("alt", ""))
        parent["allText"] = parent["allText"] or tag["allText"]
        parent["allAlternatives"] = parent["allAlternatives"] or bool(own_alternative) or tag["allAlternatives"]
        excluded = "hidden" in attrs or attrs.get("aria-hidden", "").lower() == "true"
        if not excluded:
            parent["text"] = _short_text(parent["text"], tag["text"])
            parent["alternatives"] = _short_text(parent["alternatives"], _short_text(own_alternative, tag["alternatives"]))
            # Option text and a textarea's own value are not label text.
            value = closed and tag["name"] in ("select", "textarea")
            parent["labelText"] = parent["labelText"] or (not value and tag["labelText"])
            parent["labelAlternatives"] = parent["labelAlternatives"] or bool(own_alternative) or (not value and tag["labelAlternatives"])
        if parent["firstControl"] is None:
            parent["firstControl"] = tag if _labelable(tag) else tag["firstControl"]
        parent["hasHeader"] = parent["hasHeader"] or tag["name"] == "th" or tag["hasHeader"]

    def close_tag(name, end, closed):
        named_positions = positions.get(name, [])
        # Template contents cannot close elements outside their own fragment.
        templates = positions.get("template", [])
        boundary = templates[-1] if templates else 0
        if named_positions and named_positions[-1] >= boundary:
            position = named_positions[-1]
            while len(stack) > position:
                finish(end, closed and len(stack) == position + 1)

    cursor = 0
    while cursor < len(source):
        start = source.find("<", cursor)
        if start < 0:
            add_text(source[cursor:])
            break
        add_text(source[cursor:start])
        if source.startswith("<!--", start):
            close = source.find("-->", start + 4)
            cursor = len(source) if close < 0 else close + 3
            continue
        if source.startswith("<![CDATA[", start):
            foreign = bool(positions.get("svg") or positions.get("math"))
            close = source.find("]]>" if foreign else ">", start + 9)
            if foreign:
                add_text(source[start + 9:len(source) if close < 0 else close], references=False)
            cursor = len(source) if close < 0 else close + (3 if foreign else 1)
            continue
        match = OPENER.match(source, start)
        if not match:
            add_text("<")
            cursor = start + 1
            continue
        end, quote = match.end(), ""
        value_state = "attribute"
        while end < len(source):
            character = source[end]
            if quote:
                if character == quote:
                    quote = ""
                    value_state = "attribute"
            elif character in (">", "<"):
                break
            elif value_state == "before-value":
                if character not in HTML_SPACE:
                    if character in ('"', "'"):
                        quote = character
                    else:
                        value_state = "unquoted"
            elif character in HTML_SPACE:
                value_state = "attribute"
            elif character == "=" and value_state != "unquoted":
                value_state = "before-value"
            end += 1
        if end == len(source) or source[end] != ">":
            add_text(source[start:end])
            cursor = end
            continue
        cursor = end + 1
        name = match.group(2).lower()
        if match.group(1):
            close_tag(name, cursor, True)
            continue
        if name in CLOSES_PARAGRAPH:
            close_tag("p", start, False)
        if name in SEPARATE_ELEMENTS:
            close_tag(name, start, False)
        attrs = _attributes(source[match.end():end].removesuffix("/"))
        parent = stack[-1] if stack else None
        tag = {
            "name": name, "attributes": attrs, "index": start,
            "location": _location(source, start, source[start:cursor]), "parent": parent,
            "closeEnd": cursor,
            "hidden": bool((parent and parent["hidden"]) or "hidden" in attrs),
            "ariaHidden": bool((parent and parent["ariaHidden"]) or attrs.get("aria-hidden", "").lower() == "true"),
            "inert": bool((parent and parent["inert"]) or name == "template"),
            "text": "", "allText": False, "alternatives": "", "allAlternatives": False,
            "labelText": False, "labelAlternatives": False, "hasHeader": False, "firstControl": None,
        }
        if not tag["inert"] and name not in ("script", "style"):
            tags.append(tag)
        positions.setdefault(name, []).append(len(stack))
        stack.append(tag)
        if name in RAW_TEXT:
            close = CLOSERS[name].search(source, cursor)
            close_end = source.find(">", close.end()) if close else -1
            content_end = close.start() if close and close_end >= 0 else len(source)
            if name in ("title", "textarea"):
                add_text(source[cursor:content_end])
            cursor = close_end + 1 if close_end >= 0 else len(source)
            finish(cursor, close_end >= 0)
        elif name in VOID_ELEMENTS:
            finish(cursor, True)
    while stack:
        finish(len(source), False)
    return tags


def _reference_names(tags):
    """Collect reference-target content without following aria-labelledby.

    Descendant alternatives are folded into ancestors once. Hidden targets
    retain their text.
    """
    named, dependents, queue = set(), {}, []

    def depend(target, tag):
        dependents.setdefault(target["index"], []).append(tag)

    for tag in tags:
        attrs = tag["attributes"]
        content = (tag["allText"] or tag["allAlternatives"]) if tag["hidden"] or tag["ariaHidden"] else (tag["text"] or tag["alternatives"])
        if _trim(attrs.get("aria-label", "")) or _trim(attrs.get("alt", "")) or _trim(attrs.get("title", "")) or content:
            named.add(tag["index"])
            queue.append(tag)
        parent = tag["parent"]
        if parent is not None and (parent["hidden"] or parent["ariaHidden"] or (not tag["hidden"] and not tag["ariaHidden"])):
            depend(tag, parent)
    at = 0
    while at < len(queue):
        for tag in dependents.get(queue[at]["index"], []):
            if tag["index"] not in named:
                named.add(tag["index"])
                queue.append(tag)
        at += 1
    return named


def _elements_named(tags, name):
    return [tag for tag in tags if tag["name"] == name]


GRANDFATHERED_LANGUAGES = frozenset("""art-lojban cel-gaulish en-gb-oed i-ami i-bnn i-default
    i-enochian i-hak i-klingon i-lux i-mingo i-navajo i-pwn i-tao i-tay i-tsu no-bok no-nyn
    sgn-be-fr sgn-be-nl sgn-ch-de zh-guoyu zh-hakka zh-min zh-min-nan zh-xiang""".split())


def _valid_language(value):
    if value.lower() in GRANDFATHERED_LANGUAGES:
        return True
    if not re.fullmatch(r"[a-z]{2,3}(-[a-z0-9]{1,8})*", value, re.IGNORECASE | re.ASCII):
        return False
    parts = value.lower().split("-")
    for at in range(1, len(parts)):
        if len(parts[at]) != 1:
            continue
        if parts[at] == "x":
            return at + 1 < len(parts)
        if at + 1 == len(parts) or len(parts[at + 1]) < 2:
            return False
    return True


def _manual_baseline():
    return [
        item(
            "color-only-communication",
            "Confirm that color is not the only way information, status, or required action is conveyed.",
            certainty="manual",
            severity="info",
            evidence="human",
            wcag=["1.4.1"],
            remediation="Pair color with text, shape, pattern, position, or another programmatically available cue.",
            verification="Review each state visually and with color or custom styles disabled.",
        ),
        item(
            "contrast-rendered",
            "Measure rendered foreground and background colors, including states, images, gradients, and transparency.",
            certainty="manual",
            severity="info",
            evidence="runtime",
            wcag=["1.4.3", "1.4.11"],
            remediation="Adjust rendered colors that do not meet the applicable text or non-text threshold.",
            verification="Measure computed colors in the browser and inspect every interactive state.",
        ),
        item(
            "landmark-structure",
            "Review the rendered landmark structure, including nesting, repeated landmark labels, and content outside landmarks.",
            certainty="manual",
            severity="info",
            evidence="runtime",
            wcag=["1.3.1", "2.4.1"],
            remediation="Use native landmark elements and label repeated landmarks of the same type when their purposes differ.",
            verification="Inspect the accessibility tree and navigate the page with a screen reader landmark list.",
        ),
    ]


def _profile_checks(profile):
    checks = []
    if profile in ("cvi", "all"):
        cvi = [
            (
                "cvi-individual-profile",
                "Review the experience against the person’s individual CVI profile and preferred presentation.",
                "Make presentation, contrast, spacing, field complexity, and pacing adjustable.",
                "Evaluate with the person or a qualified specialist; no universal palette or ratio establishes CVI access.",
            ),
            (
                "cvi-visual-complexity",
                "Review clutter, crowding, background complexity, and competing visual targets.",
                "Reduce simultaneous visual demands and allow isolation of the current task.",
                "Observe target recognition across realistic screens, not isolated components only.",
            ),
            (
                "cvi-fatigue-motion",
                "Review visual fatigue, latency, motion, and the time needed to find and interpret targets.",
                "Provide pauses, stable layouts, reduced motion, and enough processing time.",
                "Test over a representative session with the person’s preferred pacing.",
            ),
            (
                "cvi-multisensory-alternatives",
                "Confirm that important information has usable nonvisual or multisensory alternatives.",
                "Provide meaningful speech, sound, touch, or text alternatives chosen with the person.",
                "Complete key tasks using the person’s preferred combination of senses.",
            ),
        ]
        for rule_id, message, remediation, verification in cvi:
            checks.append(
                item(
                    rule_id,
                    message,
                    classification="supplemental",
                    certainty="manual",
                    severity="info",
                    evidence="human",
                    remediation=remediation,
                    verification=verification,
                )
            )
    if profile in ("switch", "all"):
        switch = [
            (
                "switch-control-verification",
                "Complete the primary flow with the operating system’s Switch Control.",
                [],
                "Use native semantics, predictable focus order, and visible focus; remove unreachable controls.",
                "Navigate, activate, dismiss, recover from errors, and complete the task using switch input only.",
            ),
            (
                "switch-timing-preferences",
                "Confirm scan speed, dwell, repeat filtering, and time limits can match the person’s needs.",
                [],
                "Expose timing choices and avoid a universal dwell or repeat interval.",
                "Test slow and fast settings with the person’s switch configuration.",
            ),
            (
                "switch-simple-action",
                "Confirm complex pointer gestures have a single-switch or simple-action alternative.",
                ["2.5.1", "2.5.7"],
                "Add controls for drag, path, multipoint, and pointer-only actions.",
                "Complete every pointer-driven action using focus and a single activation command.",
            ),
        ]
        for rule_id, message, wcag, remediation, verification in switch:
            checks.append(
                item(
                    rule_id,
                    message,
                    classification="supplemental",
                    certainty="manual",
                    severity="info",
                    evidence="human",
                    wcag=wcag,
                    remediation=remediation,
                    verification=verification,
                )
            )
    return checks


def scan_source(source, target, profile=None, fragment=False):
    """Scan HTML source. With fragment, rules about the whole document are skipped."""
    tags = _tags(source)
    findings = []
    manual = _manual_baseline()
    html = next((tag for tag in tags if tag["name"] == "html"), None)
    lang = _trim(html["attributes"].get("lang", "")) if html else ""
    root_location = html["location"] if html else {"line": 1, "column": 1}
    if fragment:
        pass  # A fragment has no document element to carry a language or title.
    elif lang and not _is_templated(lang) and not _valid_language(lang):
        findings.append(item("document-language-invalid", f"The document language {json.dumps(lang, ensure_ascii=False)} is not a well-formed language tag.", wcag=["3.1.1"], location=root_location, remediation="Use a BCP 47 language tag such as en, en-GB, or zh-Hant.", verification="Confirm a screen reader switches to the intended voice for the page."))
    elif not lang:
        findings.append(item("document-language", "The document does not declare a default language.", wcag=["3.1.1"], location=html["location"] if html else {"line": 1, "column": 1}, remediation="Add a valid lang attribute to the html element.", verification="Inspect the accessibility tree and confirm language changes are also marked."))

    if not fragment:
        titles = _elements_named(tags, "title")
        title = titles[0] if titles else None
        if not title or not title["text"]:
            findings.append(item("document-title", "The document has no title.", wcag=["2.4.2"], location=title["location"] if title else root_location, remediation="Add a title element that names the page and, where useful, the site.", verification="Confirm the title identifies the page in a tab list and a history list."))

    referenced_ids = {reference for tag in tags for name in ID_REFERENCE_ATTRIBUTES for reference in _words(tag["attributes"].get(name, ""))}

    ids = {}
    for tag in tags:
        identifier = tag["attributes"].get("id")
        if not identifier:
            continue
        if identifier in ids:
            # A repeated id breaks a name or relationship only when something refers to it.
            referenced = identifier in referenced_ids
            quoted_identifier = json.dumps(identifier, ensure_ascii=False)
            findings.append(item("duplicate-id", f"The id {quoted_identifier} is used more than once.", classification="normative" if referenced else "advisory", severity="error" if referenced else "warning", wcag=["1.3.1", "4.1.2"] if referenced else [], location=tag["location"], remediation="Give each relationship target a unique id and update its references.", verification=f"Confirm every reference to {quoted_identifier} resolves to one intended element."))
        else:
            ids[identifier] = tag

    names = _reference_names(tags)

    def labelled_by(attrs):
        return any(reference in ids and ids[reference]["index"] in names for reference in _words(attrs.get("aria-labelledby", "")))

    def named_by_attribute(attrs):
        return bool(_trim(attrs.get("aria-label", "")) or labelled_by(attrs) or _trim(attrs.get("title", "")))

    exposed_tags = [tag for tag in tags if not tag["hidden"]]

    for tag in exposed_tags:
        name, attrs = tag["name"], tag["attributes"]
        if name == "img":
            kind = "image"
        elif name == "input" and attrs.get("type", "").lower() == "image":
            kind = "image button"
        elif name == "area" and "href" in attrs:
            kind = "image map area"
        else:
            continue
        if "alt" not in attrs or (name != "img" and not _trim(attrs["alt"])):
            if named_by_attribute(attrs):
                continue
            hidden = attrs.get("role", "").lower() in ("none", "presentation") or tag["ariaHidden"]
            if name == "img" and hidden:
                continue
            message = "An image has no alt attribute." if kind == "image" else f"An {kind} has no alt attribute or other text alternative."
            findings.append(item("image-alt-missing", message, wcag=["1.1.1"], location=tag["location"], remediation='Add contextual alternative text, or alt="" when the image is intentionally decorative.', verification="Review the image in context and confirm the accessible name communicates its purpose."))
        elif name == "img" and not _trim(attrs["alt"]):
            manual.append(item("image-alt-empty-context", "An image uses empty alternative text; that can be correct only when its content is redundant or decorative.", certainty="manual", severity="info", evidence="human", wcag=["1.1.1"], location=tag["location"], remediation='Keep alt="" for decorative images; otherwise provide concise contextual alternative text.', verification="Review adjacent content and the task with images unavailable."))

    label_fors = set()
    wrapped_controls = set()
    for label in _elements_named(tags, "label"):
        if not label["labelText"] and not label["labelAlternatives"]:
            continue
        if label["attributes"].get("for"):
            label_fors.add(label["attributes"]["for"])
        elif label["firstControl"] is not None:
            # Without a for attribute, a label names the first control inside it.
            wrapped_controls.add(label["firstControl"]["index"])

    def named_by_label(tag):
        return tag["attributes"].get("id") in label_fors or tag["index"] in wrapped_controls

    for tag in (candidate for candidate in exposed_tags if candidate["name"] in ("input", "select", "textarea")):
        attrs = tag["attributes"]
        if (attrs.get("type") or "text").lower() in ("hidden", "button", "submit", "reset", "image"):
            continue
        named = (attrs.get("id") in label_fors) or tag["index"] in wrapped_controls or named_by_attribute(attrs)
        if not named:
            findings.append(item("form-label", "A form control has no source-visible label or accessible-name reference.", certainty="potential", wcag=["1.3.1", "3.3.2", "4.1.2"], location=tag["location"], remediation="Associate a visible label with the control and preserve its accessible name.", verification="Inspect the computed accessible name; account for labels created at runtime."))

    for tag in exposed_tags:
        if _tabindex_sign(tag["attributes"].get("tabindex", "")) == 1:
            findings.append(item("focus-positive-tabindex", "A positive tabindex can create a focus order that diverges from reading order.", certainty="potential", severity="warning", wcag=["2.4.3"], location=tag["location"], remediation='Use DOM order and tabindex="0" or native focusability instead of a positive value.', verification="Traverse the complete flow with Tab, Shift+Tab, and Switch Control."))

    previous_heading = 0
    for tag in (candidate for candidate in exposed_tags if re.fullmatch(r"h[1-6]", candidate["name"])):
        level = int(tag["name"][1])
        if previous_heading and level > previous_heading + 1:
            findings.append(item("heading-order", f"Heading level jumps from h{previous_heading} to h{level}.", classification="advisory", certainty="potential", severity="warning", wcag=["1.3.1", "2.4.6"], location=tag["location"], remediation="Use heading levels that reflect the content hierarchy without skipping a parent level.", verification="Review the heading outline and confirm it matches the information structure."))
        previous_heading = level

    for link in _elements_named(exposed_tags, "a"):
        attrs = link["attributes"]
        # Without href an anchor is a placeholder or a named target, not a link.
        if "href" not in attrs:
            continue
        if labelled_by(attrs):
            continue
        text = _trim(attrs.get("aria-label", "")) or link["text"] or link["alternatives"] or _trim(attrs.get("title", ""))
        if not text or re.fullmatch(r"click here|read more|learn more|more", text, re.IGNORECASE):
            index = link["index"]
            findings.append(item("link-purpose", "A link has empty or generic source-visible text.", certainty="potential", severity="warning", wcag=["2.4.4"], location=_location(source, index, source[index:index + 120]), remediation="Write link text that identifies the destination or action in context.", verification="Review the computed accessible name and a links-only list."))

    button_verification = "Review the computed accessible name and activate the button by voice."
    for button in _elements_named(exposed_tags, "button"):
        if not (named_by_attribute(button["attributes"]) or named_by_label(button) or button["text"] or button["alternatives"]):
            findings.append(item("button-name", "A button has no source-visible text or accessible name.", certainty="potential", wcag=["4.1.2"], location=button["location"], remediation="Give the button visible text, or an aria-label when it shows only an icon.", verification=button_verification))

    for tag in exposed_tags:
        name, attrs = tag["name"], tag["attributes"]

        if name == "input" and attrs.get("type", "").lower() == "button" and not _trim(attrs.get("value", "")) and not named_by_attribute(attrs) and not named_by_label(tag):
            findings.append(item("button-name", "A button has no source-visible text or accessible name.", certainty="potential", wcag=["4.1.2"], location=tag["location"], remediation="Give the input a value, or an aria-label when it shows only an icon.", verification=button_verification))

        if name in ("iframe", "frame") and not named_by_attribute(attrs) and attrs.get("aria-hidden") != "true" and "hidden" not in attrs:
            findings.append(item("frame-title", "A frame has no title or other accessible name.", wcag=["4.1.2"], location=tag["location"], remediation="Add a title attribute that says what the frame contains.", verification="List the frames with a screen reader and confirm each can be told apart."))

        if name == "meta" and attrs.get("name", "").lower() == "viewport":
            content = attrs.get("content", "")
            scalable = re.search(r"user-scalable\s*=\s*([^,;\s]+)", content, re.IGNORECASE)
            scalable = scalable.group(1).lower() if scalable else None
            maximum = re.search(r"maximum-scale\s*=\s*([\d.]+)", content, re.IGNORECASE | re.ASCII)
            try:
                maximum = float(maximum.group(1)) if maximum else None
            except ValueError:
                maximum = None
            if scalable in ("no", "0") or (maximum is not None and maximum < 2):
                findings.append(item("meta-viewport", "The viewport setting stops or limits pinch zoom.", wcag=["1.4.4"], location=tag["location"], remediation="Remove user-scalable=no and any maximum-scale below 2.", verification="Zoom the page to 200% on a phone and confirm nothing is lost."))

        role = _trim(attrs.get("role", ""))
        if role and not _is_templated(role) and not any(token in ARIA_ROLES or re.fullmatch(r"(doc|graphics)-[a-z]+", token) for token in role.lower().split()):
            findings.append(item("aria-role-invalid", f"The role {json.dumps(role, ensure_ascii=False)} is not a role an author can use.", wcag=["4.1.2"], location=tag["location"], remediation="Use a native element, or a role defined in WAI-ARIA.", verification="Inspect the accessibility tree and confirm the exposed role."))

        tabindex = _tabindex_sign(attrs.get("tabindex", ""))
        if tabindex is not None:
            focusable = tabindex >= 0
        else:
            focusable = "disabled" not in attrs and (name in ("button", "select", "textarea") or (name == "input" and attrs.get("type", "").lower() != "hidden") or (name == "a" and "href" in attrs))
        if focusable and tag["ariaHidden"]:
            findings.append(item("aria-hidden-focus", "A focusable control is hidden from assistive technology with aria-hidden.", certainty="potential", wcag=["4.1.2"], location=tag["location"], remediation="Remove aria-hidden, or take the control out of the focus order while it is hidden.", verification="Tab through the page with a screen reader and confirm nothing is silent."))

    for level in range(1, 7):
        for heading in _elements_named(exposed_tags, f"h{level}"):
            if not (named_by_attribute(heading["attributes"]) or heading["text"] or heading["alternatives"]):
                findings.append(item("empty-heading", "A heading has no source-visible text.", classification="advisory", certainty="potential", severity="warning", wcag=["1.3.1", "2.4.6"], location=heading["location"], remediation="Give the heading text, or remove the heading element.", verification="Review the heading list in a screen reader."))

    for table in _elements_named(exposed_tags, "table"):
        if not table["hasHeader"]:
            index = table["index"]
            manual.append(item("table-headers-context", "A table has no source-visible header cells; determine whether it presents data or is only layout.", certainty="manual", severity="info", evidence="human", wcag=["1.3.1"], location=_location(source, index, source[index:min(table["closeEnd"], index + 120)]), remediation="For data tables, add correctly scoped headers and a useful caption when needed.", verification="Navigate the table by row and column with a screen reader."))

    for tag in exposed_tags:
        attrs = tag["attributes"]
        interactive = tag["name"] in ("button", "input", "select", "textarea") or (tag["name"] == "a" and bool(attrs.get("href"))) or bool(re.fullmatch(r"button|link|checkbox|radio|switch|tab|menuitem", attrs.get("role", "")))
        if not interactive:
            continue
        style = attrs.get("style", "")
        width = re.search(r"(?:^|;)\s*width\s*:\s*([\d.]+)px", style, re.IGNORECASE)
        height = re.search(r"(?:^|;)\s*height\s*:\s*([\d.]+)px", style, re.IGNORECASE)
        if _css_number(width) < 24 or _css_number(height) < 24:
            manual.append(item("target-size-spacing", "A source dimension is below 24 CSS pixels; rendered size, spacing, and WCAG exceptions still require review.", certainty="manual", severity="info", evidence="runtime", wcag=["2.5.8"], location=tag["location"], remediation="Increase the rendered target or provide sufficient spacing or an applicable exception.", verification="Measure rendered boxes and spacing at representative viewport sizes and zoom levels."))

    for tag in exposed_tags:
        attrs = tag["attributes"]
        executable = (tag["name"] in ("audio", "video") and "autoplay" in attrs) or (tag["name"] == "meta" and attrs.get("http-equiv", "").lower() == "refresh")
        if executable:
            manual.append(item("timing-media-control", "Source markup configures automatic media or refresh behavior that needs runtime timing review.", certainty="manual", severity="info", evidence="runtime", wcag=["2.2.1"] if tag["name"] == "meta" else ["1.4.2", "2.2.2"], location=tag["location"], remediation="Provide pause, stop, hide, disable, or adjustment controls as applicable.", verification="Exercise the behavior in the browser and evaluate the complete timing policy."))

    manual.extend(_profile_checks(profile))
    return create_report("file", target, findings, manual)
