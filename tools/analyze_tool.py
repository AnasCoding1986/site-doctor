"""The checks. Plain code, no AI, so the same page always gives the same result."""

import re

from bs4 import BeautifulSoup, Tag

VAGUE_LINK_TEXT = {"click here", "here", "read more", "more", "link", "this"}
MIN_CONTRAST = 4.5  # WCAG AA for normal text


def _hex_to_rgb(value: str) -> tuple[int, int, int] | None:
    match = re.fullmatch(r"#([0-9a-f]{3}|[0-9a-f]{6})", value.strip().lower())
    if not match:
        return None
    digits = match.group(1)
    if len(digits) == 3:
        digits = "".join(d * 2 for d in digits)
    return tuple(int(digits[i:i + 2], 16) for i in (0, 2, 4))


def _luminance(rgb: tuple[int, int, int]) -> float:
    channels = []
    for value in rgb:
        c = value / 255
        channels.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]


def contrast_ratio(tag: Tag) -> float | None:
    """Contrast of an element whose inline style sets both colours in hex."""
    style = {}
    for rule in (tag.get("style") or "").split(";"):
        name, _, value = rule.partition(":")
        style[name.strip().lower()] = value.replace("!important", "").strip()
    text = _hex_to_rgb(style.get("color", ""))
    background = _hex_to_rgb(style.get("background-color") or style.get("background", ""))
    if text is None or background is None:
        return None
    light, dark = sorted((_luminance(text), _luminance(background)), reverse=True)
    return (light + 0.05) / (dark + 0.05)


def link_name(link: Tag) -> str:
    """The name a screen reader would read for a link."""
    label = (link.get("aria-label") or "").strip()
    if label:
        return label
    text = link.get_text(" ", strip=True)
    alts = [img.get("alt", "").strip() for img in link.find_all("img")]
    return " ".join(part for part in [text, *alts] if part) or (link.get("title") or "").strip()


def is_bad_link(link: Tag) -> bool:
    if link.get("aria-hidden") == "true" or link.get("aria-labelledby"):
        return False
    name = link_name(link).lower().strip(" .»>→")
    return not name or name in VAGUE_LINK_TEXT


def analyze_page(html: str) -> list[dict]:
    """Return the problems found on the page. An empty list means none."""
    soup = BeautifulSoup(html, "html.parser")
    found: list[dict] = []

    def add(kind: str, severity: str, element: str, suggestion: str) -> None:
        found.append({"type": kind, "severity": severity, "element": element, "suggestion": suggestion})

    # An empty alt is correct for a decorative image, so only a missing one counts
    for img in soup.find_all("img"):
        hidden = img.get("aria-hidden") == "true" or img.get("role") in ("presentation", "none")
        if not img.has_attr("alt") and not img.get("aria-label") and not hidden:
            add("missing_alt_text", "high", str(img), "The image has no alt text, so a screen reader cannot describe it.")

    headings = soup.find_all("h1")
    if not headings:
        add("missing_h1", "high", "(no h1 on the page)", "The page has no main heading.")
    for h1 in headings:
        if not h1.get_text(strip=True) and not any(img.get("alt", "").strip() for img in h1.find_all("img")):
            add("empty_h1", "high", str(h1), "The main heading is empty.")

    description = soup.find("meta", attrs={"name": re.compile("^description$", re.I)})
    if description is None or not (description.get("content") or "").strip():
        element = str(description) if description else "(no meta description on the page)"
        add("missing_meta_description", "medium", element, "Search engines have no description to show.")

    for link in soup.find_all("a", href=True):
        if is_bad_link(link):
            add("poor_link_text", "medium", str(link), "The link text does not say where the link goes.")

    root = soup.find("html")
    if root is None or not (root.get("lang") or "").strip():
        add("missing_lang", "medium", "(no lang on the html tag)", "The page does not state its language.")

    for tag in soup.find_all(style=True):
        ratio = contrast_ratio(tag)
        if ratio is not None and ratio < MIN_CONTRAST:
            add("low_contrast", "medium", str(tag),
                f"Text contrast is {ratio:.1f}:1. It should be at least {MIN_CONTRAST}:1.")

    return found
