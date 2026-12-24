"""Checks each fix the model suggests before a person sees it.

The page being audited is untrusted text, and a model can be wrong. A fix is
kept only if it solves the reported problem and changes nothing else.
"""

from bs4 import BeautifulSoup, Tag

from tools.analyze_tool import MIN_CONTRAST, contrast_ratio, is_bad_link

TAG_OF = {
    "missing_alt_text": "img", "missing_h1": "h1", "empty_h1": "h1",
    "missing_meta_description": "meta", "poor_link_text": "a", "missing_lang": "html",
}
MAY_CHANGE = {
    "missing_alt_text": {"alt"},
    "poor_link_text": {"aria-label"},
    "missing_lang": {"lang"},
    "missing_meta_description": {"name", "content"},
    "low_contrast": {"style"},
}
SAFE_STYLE_CHANGES = {"color", "background-color", "background"}


def _first_tag(html: str) -> tuple[Tag | None, int]:
    tags = BeautifulSoup(html, "html.parser").find_all(True, recursive=False)
    return (tags[0] if tags else None), len(tags)


def _style(tag: Tag) -> dict[str, str]:
    rules = (rule.partition(":") for rule in (tag.get("style") or "").split(";") if rule.strip())
    return {name.strip().lower(): value.strip() for name, _, value in rules}


def problem_with(kind: str, original: str, fixed: str) -> str | None:
    """Return why the fix is refused, or None if it is good."""
    new, count = _first_tag(fixed)
    if new is None or count != 1:
        return "it is not a single HTML element"
    old, _ = _first_tag(original) if original.startswith("<") else (None, 0)

    expected = TAG_OF.get(kind) or (old.name if old else None)
    if new.name != expected:
        return f"it is a <{new.name}>, not a <{expected}>"

    before, after = (dict(old.attrs) if old else {}), dict(new.attrs)
    changed = {name for name in before.keys() | after.keys() if before.get(name) != after.get(name)}
    extra = changed - MAY_CHANGE.get(kind, set())
    if extra:
        return f"it also changes {', '.join(sorted(extra))}"

    old_children = [(t.name, dict(t.attrs)) for t in old.find_all(True)] if old else []
    if [(t.name, dict(t.attrs)) for t in new.find_all(True)] != old_children:
        return "it changes the elements inside"

    if kind == "missing_alt_text":
        solved = new.has_attr("alt")
    elif kind in ("missing_h1", "empty_h1"):
        solved = bool(new.get_text(strip=True))
    elif kind == "missing_meta_description":
        solved = (new.get("name") or "").lower() == "description" and bool((new.get("content") or "").strip())
    elif kind == "poor_link_text":
        solved = not is_bad_link(new)
    elif kind == "missing_lang":
        solved = bool((new.get("lang") or "").strip())
    else:  # low_contrast
        a, b = _style(old), _style(new)
        if {n for n in a.keys() | b.keys() if a.get(n) != b.get(n)} - SAFE_STYLE_CHANGES:
            return "it changes more than the colours"
        if old.get_text() != new.get_text():
            return "it changes the text"
        ratio = contrast_ratio(new)
        solved = ratio is not None and ratio >= MIN_CONTRAST
    return None if solved else "it does not solve the problem"
