"""Conservative dependency-free HTML source scanner."""

import bisect
import json
import re

from .report import create_report, item


# Quoted attribute values may contain angle brackets.
TAG_PATTERN = re.compile(r"<([a-zA-Z][\w:-]*)((?:\s(?:\"[^\"]*\"|'[^']*'|[^\"'<>])*)?)/?>")
ANY_TAG_PATTERN = re.compile(r"</?[a-zA-Z](?:\"[^\"]*\"|'[^']*'|[^\"'<>])*>")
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
ATTR_PATTERN = re.compile(r"([^\s=/>]+)(?:\s*=\s*(?:\"([^\"]*)\"|'([^']*)'|([^\s>]+)))?")


def _attributes(raw):
    return {match.group(1).lower(): next((value for value in match.groups()[1:] if value is not None), "") for match in ATTR_PATTERN.finditer(raw)}


# Line starts for the source being scanned, computed once. Counting newlines
# from the top for every tag made a large page take seconds.
_line_index = {"source": "", "starts": [0]}


def _line_starts(source):
    if _line_index["source"] is not source:
        starts = [0]
        at = source.find("\n")
        while at >= 0:
            starts.append(at + 1)
            at = source.find("\n", at + 1)
        _line_index["source"] = source
        _line_index["starts"] = starts
    return _line_index["starts"]


def _location(source, index, excerpt):
    starts = _line_starts(source)
    line = bisect.bisect_right(starts, index) - 1
    return {
        "line": line + 1,
        "column": index - starts[line] + 1,
        "excerpt": re.sub(r"\s+", " ", excerpt).strip()[:160],
    }


def _tags(source):
    return [
        {
            "name": match.group(1).lower(),
            "attributes": _attributes(match.group(2) or ""),
            "index": match.start(),
            "end": match.end(),
            "location": _location(source, match.start(), match.group(0)),
        }
        for match in TAG_PATTERN.finditer(source)
    ]


def _blank_spans(source, names, comments):
    """Blank whole elements, and optionally comments, keeping every offset and line number.

    One pass: once a kind has no closing tag left it is not searched for again,
    so unclosed openers cannot make this quadratic.
    """
    opener = re.compile(("<!--|" if comments else "") + "<(" + "|".join(names) + r")\b", re.IGNORECASE)
    exhausted = set()
    parts = []
    copied = 0
    position = 0
    while True:
        match = opener.search(source, position)
        if not match:
            break
        position = match.end()
        kind = (match.group(1) or "-->").lower()
        if kind in exhausted:
            continue
        end = -1
        if kind == "-->":
            at = source.find("-->", match.start() + 4)
            if at >= 0:
                end = at + 3
        else:
            close = re.compile(rf"</{kind}\s*>", re.IGNORECASE).search(source, match.end())
            if close:
                end = close.end()
        if end < 0:
            exhausted.add(kind)
            continue
        parts.append(source[copied:match.start()])
        parts.append(re.sub(r"[^\n]", " ", source[match.start():end]))
        copied = position = end
    parts.append(source[copied:])
    return "".join(parts)


def _mask_non_markup(source):
    """Blank comments, scripts, and styles while keeping every offset and line number."""
    return _blank_spans(source, ("script", "style"), True)


def _stripped_text(fragment):
    return re.sub(r"\s+", " ", ANY_TAG_PATTERN.sub(" ", fragment)).strip()


def _elements_named(source, tags, name):
    """Each element of one name, up to its closing tag or the next opening tag of that name.

    Ranges never overlap, so the work stays linear in the size of the source
    however many openers are left unclosed.
    """
    closings = re.compile(rf"</{name}\s*>", re.IGNORECASE).finditer(source)
    openers = [tag for tag in tags if tag["name"] == name]
    elements = []
    close = next(closings, None)
    for position, tag in enumerate(openers):
        while close and close.start() < tag["end"]:
            close = next(closings, None)
        if not close:
            break
        following = openers[position + 1] if position + 1 < len(openers) else None
        if following and following["index"] < close.start():
            elements.append({"tag": tag, "contentEnd": following["index"], "end": following["index"]})
        else:
            elements.append({"tag": tag, "contentEnd": close.start(), "end": close.end()})
    return elements


def _tags_between(tags, start, end):
    """The tags that start between two offsets. Tags are in source order."""
    low = bisect.bisect_left(tags, start, key=lambda tag: tag["index"])
    high = bisect.bisect_left(tags, end, key=lambda tag: tag["index"])
    return tags[low:high]


def _alternatives_in(tags, start, end):
    """The text alternatives of images and labelled elements between two offsets."""
    inside = (tag["attributes"] for tag in _tags_between(tags, start, end))
    return " ".join(attrs.get("aria-label", "").strip() or attrs.get("alt", "").strip() for attrs in inside).strip()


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
    source = _mask_non_markup(source)
    tags = _tags(source)
    findings = []
    manual = _manual_baseline()
    html = next((tag for tag in tags if tag["name"] == "html"), None)
    lang = html["attributes"].get("lang", "").strip() if html else ""
    root_location = html["location"] if html else {"line": 1, "column": 1}
    if fragment:
        pass  # A fragment has no document element to carry a language or title.
    elif lang and not _is_templated(lang) and not re.fullmatch(r"[a-z]{2,3}(-[a-z0-9]{1,8})*", lang, re.IGNORECASE | re.ASCII):
        findings.append(item("document-language-invalid", f"The document language {json.dumps(lang, ensure_ascii=False)} is not a well-formed language tag.", wcag=["3.1.1"], location=root_location, remediation="Use a BCP 47 language tag such as en, en-GB, or zh-Hant.", verification="Confirm a screen reader switches to the intended voice for the page."))
    elif not lang:
        findings.append(item("document-language", "The document does not declare a default language.", wcag=["3.1.1"], location=html["location"] if html else {"line": 1, "column": 1}, remediation="Add a valid lang attribute to the html element.", verification="Inspect the accessibility tree and confirm language changes are also marked."))

    if not fragment:
        titles = _elements_named(source, tags, "title")
        title = titles[0] if titles else None
        if not title or not _stripped_text(source[title["tag"]["end"]:title["contentEnd"]]):
            findings.append(item("document-title", "The document has no title.", wcag=["2.4.2"], location=title["tag"]["location"] if title else root_location, remediation="Add a title element that names the page and, where useful, the site.", verification="Confirm the title identifies the page in a tab list and a history list."))

    all_ids = {tag["attributes"]["id"] for tag in tags if tag["attributes"].get("id")}
    referenced_ids = {reference for tag in tags for name in ID_REFERENCE_ATTRIBUTES for reference in tag["attributes"].get(name, "").split()}

    def labelled_by(attrs):
        return any(reference in all_ids for reference in attrs.get("aria-labelledby", "").split())

    def named_by_attribute(attrs):
        """A name from aria-label, an aria-labelledby that points at something, or title."""
        return bool(attrs.get("aria-label", "").strip() or labelled_by(attrs) or attrs.get("title", "").strip())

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

    for tag in tags:
        name, attrs = tag["name"], tag["attributes"]
        if name == "img":
            kind = "image"
        elif name == "input" and attrs.get("type", "").lower() == "image":
            kind = "image button"
        elif name == "area" and "href" in attrs:
            kind = "image map area"
        else:
            continue
        if "alt" not in attrs:
            if named_by_attribute(attrs):
                continue
            hidden = attrs.get("role", "").lower() in ("none", "presentation") or attrs.get("aria-hidden", "").lower() == "true"
            if name == "img" and hidden:
                continue
            message = "An image has no alt attribute." if kind == "image" else f"An {kind} has no alt attribute or other text alternative."
            findings.append(item("image-alt-missing", message, wcag=["1.1.1"], location=tag["location"], remediation='Add contextual alternative text, or alt="" when the image is intentionally decorative.', verification="Review the image in context and confirm the accessible name communicates its purpose."))
        elif name == "img" and not attrs["alt"].strip():
            manual.append(item("image-alt-empty-context", "An image uses empty alternative text; that can be correct only when its content is redundant or decorative.", certainty="manual", severity="info", evidence="human", wcag=["1.1.1"], location=tag["location"], remediation='Keep alt="" for decorative images; otherwise provide concise contextual alternative text.', verification="Review adjacent content and the task with images unavailable."))

    def labelable(tag):
        return tag["name"] in LABELABLE and not (tag["name"] == "input" and tag["attributes"].get("type", "").lower() == "hidden")

    label_fors = set()
    wrapped_controls = set()
    for label in _elements_named(source, tags, "label"):
        start, end = label["tag"]["end"], label["contentEnd"]
        # Option text and a textarea's own value are not label text.
        content = _blank_spans(source[start:end], ("select", "textarea"), False)
        # An empty label gives the control no name.
        if not _stripped_text(content) and not _alternatives_in(tags, start, end):
            continue
        if label["tag"]["attributes"].get("for"):
            label_fors.add(label["tag"]["attributes"]["for"])
        else:
            # Without a for attribute, a label names the first control inside it.
            first = next((tag for tag in _tags_between(tags, start, end) if labelable(tag)), None)
            if first:
                wrapped_controls.add(first["index"])
    for tag in (candidate for candidate in tags if candidate["name"] in ("input", "select", "textarea")):
        attrs = tag["attributes"]
        if (attrs.get("type") or "text").lower() in ("hidden", "button", "submit", "reset", "image"):
            continue
        named = (attrs.get("id") in label_fors) or tag["index"] in wrapped_controls or named_by_attribute(attrs)
        if not named:
            findings.append(item("form-label", "A form control has no source-visible label or accessible-name reference.", certainty="potential", wcag=["1.3.1", "3.3.2", "4.1.2"], location=tag["location"], remediation="Associate a visible label with the control and preserve its accessible name.", verification="Inspect the computed accessible name; account for labels created at runtime."))

    for tag in tags:
        tabindex = tag["attributes"].get("tabindex")
        # Read the leading integer, as Node's parseInt does, so "1x" counts in both.
        leading = re.match(r"\s*([+-]?[0-9]+)", tabindex or "")
        positive = bool(leading) and int(leading.group(1)) > 0
        if positive:
            findings.append(item("focus-positive-tabindex", "A positive tabindex can create a focus order that diverges from reading order.", certainty="potential", severity="warning", wcag=["2.4.3"], location=tag["location"], remediation='Use DOM order and tabindex="0" or native focusability instead of a positive value.', verification="Traverse the complete flow with Tab, Shift+Tab, and Switch Control."))

    previous_heading = 0
    for tag in (candidate for candidate in tags if re.fullmatch(r"h[1-6]", candidate["name"])):
        level = int(tag["name"][1])
        if previous_heading and level > previous_heading + 1:
            findings.append(item("heading-order", f"Heading level jumps from h{previous_heading} to h{level}.", classification="advisory", certainty="potential", severity="warning", wcag=["1.3.1", "2.4.6"], location=tag["location"], remediation="Use heading levels that reflect the content hierarchy without skipping a parent level.", verification="Review the heading outline and confirm it matches the information structure."))
        previous_heading = level

    for link in _elements_named(source, tags, "a"):
        attrs = link["tag"]["attributes"]
        # Without href an anchor is a placeholder or a named target, not a link.
        if "href" not in attrs:
            continue
        start, end = link["tag"]["end"], link["contentEnd"]
        if labelled_by(attrs):
            continue
        text = attrs.get("aria-label", "").strip() or _stripped_text(source[start:end]) or _alternatives_in(tags, start, end) or attrs.get("title", "").strip()
        if not text or re.fullmatch(r"click here|read more|learn more|more", text, re.IGNORECASE):
            index = link["tag"]["index"]
            findings.append(item("link-purpose", "A link has empty or generic source-visible text.", certainty="potential", severity="warning", wcag=["2.4.4"], location=_location(source, index, source[index:index + 120]), remediation="Write link text that identifies the destination or action in context.", verification="Review the computed accessible name and a links-only list."))

    button_verification = "Review the computed accessible name and activate the button by voice."
    for button in _elements_named(source, tags, "button"):
        start, end = button["tag"]["end"], button["contentEnd"]
        if not (named_by_attribute(button["tag"]["attributes"]) or _stripped_text(source[start:end]) or _alternatives_in(tags, start, end)):
            findings.append(item("button-name", "A button has no source-visible text or accessible name.", certainty="potential", wcag=["4.1.2"], location=button["tag"]["location"], remediation="Give the button visible text, or an aria-label when it shows only an icon.", verification=button_verification))

    for tag in tags:
        name, attrs = tag["name"], tag["attributes"]

        if name == "input" and attrs.get("type", "").lower() == "button" and not attrs.get("value", "").strip() and not named_by_attribute(attrs):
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

        role = attrs.get("role", "").strip()
        if role and not _is_templated(role) and not any(token in ARIA_ROLES or re.fullmatch(r"(doc|graphics)-[a-z]+", token) for token in role.lower().split()):
            findings.append(item("aria-role-invalid", f"The role {json.dumps(role, ensure_ascii=False)} is not a role an author can use.", wcag=["4.1.2"], location=tag["location"], remediation="Use a native element, or a role defined in WAI-ARIA.", verification="Inspect the accessibility tree and confirm the exposed role."))

        tabindex = re.match(r"\s*([+-]?[0-9]+)", attrs.get("tabindex", ""))
        if tabindex:
            focusable = int(tabindex.group(1)) >= 0
        else:
            focusable = "disabled" not in attrs and (name in ("button", "select", "textarea") or (name == "input" and attrs.get("type", "").lower() != "hidden") or (name == "a" and "href" in attrs))
        if focusable and attrs.get("aria-hidden") == "true":
            findings.append(item("aria-hidden-focus", "A focusable control is hidden from assistive technology with aria-hidden.", certainty="potential", wcag=["4.1.2"], location=tag["location"], remediation="Remove aria-hidden, or take the control out of the focus order while it is hidden.", verification="Tab through the page with a screen reader and confirm nothing is silent."))

    for level in range(1, 7):
        for heading in _elements_named(source, tags, f"h{level}"):
            start, end = heading["tag"]["end"], heading["contentEnd"]
            if not (named_by_attribute(heading["tag"]["attributes"]) or _stripped_text(source[start:end]) or _alternatives_in(tags, start, end)):
                findings.append(item("empty-heading", "A heading has no source-visible text.", classification="advisory", certainty="potential", severity="warning", wcag=["1.3.1", "2.4.6"], location=heading["tag"]["location"], remediation="Give the heading text, or remove the heading element.", verification="Review the heading list in a screen reader."))

    for table in _elements_named(source, tags, "table"):
        start, end = table["tag"]["end"], table["contentEnd"]
        if not any(tag["name"] == "th" for tag in _tags_between(tags, start, end)):
            index = table["tag"]["index"]
            manual.append(item("table-headers-context", "A table has no source-visible header cells; determine whether it presents data or is only layout.", certainty="manual", severity="info", evidence="human", wcag=["1.3.1"], location=_location(source, index, source[index:min(table["end"], index + 120)]), remediation="For data tables, add correctly scoped headers and a useful caption when needed.", verification="Navigate the table by row and column with a screen reader."))

    for tag in tags:
        attrs = tag["attributes"]
        interactive = tag["name"] in ("button", "input", "select", "textarea") or (tag["name"] == "a" and bool(attrs.get("href"))) or bool(re.fullmatch(r"button|link|checkbox|radio|switch|tab|menuitem", attrs.get("role", "")))
        if not interactive:
            continue
        style = attrs.get("style", "")
        width = re.search(r"(?:^|;)\s*width\s*:\s*([\d.]+)px", style, re.IGNORECASE)
        height = re.search(r"(?:^|;)\s*height\s*:\s*([\d.]+)px", style, re.IGNORECASE)
        if _css_number(width) < 24 or _css_number(height) < 24:
            manual.append(item("target-size-spacing", "A source dimension is below 24 CSS pixels; rendered size, spacing, and WCAG exceptions still require review.", certainty="manual", severity="info", evidence="runtime", wcag=["2.5.8"], location=tag["location"], remediation="Increase the rendered target or provide sufficient spacing or an applicable exception.", verification="Measure rendered boxes and spacing at representative viewport sizes and zoom levels."))

    for tag in tags:
        attrs = tag["attributes"]
        executable = (tag["name"] in ("audio", "video") and "autoplay" in attrs) or (tag["name"] == "meta" and attrs.get("http-equiv", "").lower() == "refresh")
        if executable:
            manual.append(item("timing-media-control", "Source markup configures automatic media or refresh behavior that needs runtime timing review.", certainty="manual", severity="info", evidence="runtime", wcag=["2.2.1"] if tag["name"] == "meta" else ["1.4.2", "2.2.2"], location=tag["location"], remediation="Provide pause, stop, hide, disable, or adjustment controls as applicable.", verification="Exercise the behavior in the browser and evaluate the complete timing policy."))

    manual.extend(_profile_checks(profile))
    return create_report("file", target, findings, manual)
