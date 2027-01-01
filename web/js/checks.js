// The checks. Plain code, no AI, so the same page always gives the same result.
// They follow tools/analyze_tool.py, so the website and the GitHub Action agree.

export const VAGUE_LINK_TEXT = new Set(["click here", "here", "read more", "more", "link", "this"]);
export const MIN_CONTRAST = 4.5; // WCAG AA for normal text
export const POINTS = { high: 10, medium: 5 };

export const KINDS = {
  missing_alt_text: { severity: "high", label: "Image without alt text", problem: "The image has no alt text, so a screen reader cannot describe it.", field: "Alt text", where: "Put this in the picture's alt text box" },
  missing_h1: { severity: "high", label: "No main heading", problem: "The page has no main heading.", field: "Main heading", where: "Add this at the top of the page, with the style Heading 1" },
  empty_h1: { severity: "high", label: "Empty main heading", problem: "The main heading is empty.", field: "Main heading", where: "Type this in the empty main heading" },
  missing_meta_description: { severity: "medium", label: "No meta description", problem: "Search engines have no description to show.", field: "Description", where: "Put this in the page's SEO settings, as the meta description" },
  poor_link_text: { severity: "medium", label: "Link text that says nothing", problem: "The link text does not say where the link goes.", field: "Link text", where: "Use these words for the link" },
  missing_lang: { severity: "medium", label: "Page language not set", problem: "The page does not state its language.", field: "Language code", where: "Set this as the language of the website" },
  low_contrast: { severity: "medium", label: "Low contrast", problem: "", field: "Text colour", where: "Use this colour for the text" },
};

export function parsePage(html) {
  return new DOMParser().parseFromString(html, "text/html");
}

function rgb(value) {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec((value || "").trim().toLowerCase());
  if (!match) return null;
  const digits = match[1].length === 3 ? [...match[1]].map((d) => d + d).join("") : match[1];
  return [0, 2, 4].map((i) => parseInt(digits.slice(i, i + 2), 16));
}

function luminance(colour) {
  const [r, g, b] = colour.map((value) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function ratio(text, background) {
  const a = rgb(text);
  const b = rgb(background);
  if (!a || !b) return null;
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** The text and background colour of an element whose inline style sets both in hex. */
export function inlineColours(element) {
  const style = {};
  for (const rule of (element.getAttribute("style") || "").split(";")) {
    const at = rule.indexOf(":");
    if (at > 0) style[rule.slice(0, at).trim().toLowerCase()] = rule.slice(at + 1).replace("!important", "").trim();
  }
  return { text: style.color || "", background: style["background-color"] || style.background || "" };
}

/** The name a screen reader would read for a link. */
export function linkName(link) {
  const label = (link.getAttribute("aria-label") || "").trim();
  if (label) return label;
  const parts = [link.textContent.replace(/\s+/g, " ").trim()];
  for (const image of link.querySelectorAll("img")) parts.push((image.getAttribute("alt") || "").trim());
  return parts.filter(Boolean).join(" ") || (link.getAttribute("title") || "").trim();
}

export function isVague(name) {
  const clean = name.toLowerCase().replace(/^[\s.»>→]+|[\s.»>→]+$/g, "");
  return !clean || VAGUE_LINK_TEXT.has(clean);
}

function isBadLink(link) {
  if (link.getAttribute("aria-hidden") === "true" || link.getAttribute("aria-labelledby")) return false;
  return isVague(linkName(link));
}

/** Return the problems on a parsed page, each with the element it is about (or null). */
export function analyzePage(page) {
  const found = [];
  const add = (type, element, problem) => {
    found.push({ id: found.length + 1, type, severity: KINDS[type].severity, problem: problem || KINDS[type].problem, element });
  };

  // An empty alt is correct for a decorative image, so only a missing one counts.
  for (const image of page.querySelectorAll("img")) {
    const hidden = image.getAttribute("aria-hidden") === "true" || ["presentation", "none"].includes(image.getAttribute("role"));
    if (!image.hasAttribute("alt") && !image.getAttribute("aria-label") && !hidden) add("missing_alt_text", image);
  }

  const headings = [...page.querySelectorAll("h1")];
  if (!headings.length) add("missing_h1", null);
  for (const heading of headings) {
    const named = [...heading.querySelectorAll("img")].some((image) => (image.getAttribute("alt") || "").trim());
    if (!heading.textContent.trim() && !named) add("empty_h1", heading);
  }

  const description = [...page.querySelectorAll("meta[name]")].find((meta) => meta.getAttribute("name").toLowerCase() === "description");
  if (!description || !(description.getAttribute("content") || "").trim()) add("missing_meta_description", description || null);

  for (const link of page.querySelectorAll("a[href]")) if (isBadLink(link)) add("poor_link_text", link);

  if (!(page.documentElement.getAttribute("lang") || "").trim()) add("missing_lang", null);

  for (const element of page.querySelectorAll("[style]")) {
    const { text, background } = inlineColours(element);
    const contrast = ratio(text, background);
    if (contrast !== null && contrast < MIN_CONTRAST) {
      add("low_contrast", element, `Text contrast is ${contrast.toFixed(1)}:1. It should be at least ${MIN_CONTRAST}:1.`);
    }
  }
  return found;
}

export function scoreOf(issues) {
  return Math.max(0, 100 - issues.reduce((lost, issue) => lost + POINTS[issue.severity], 0));
}

/** The words a visitor reads, without scripts and styles. */
export function visibleText(node) {
  const words = [];
  const walk = (parent) => {
    for (const child of parent.childNodes) {
      if (child.nodeType === 3) words.push(child.nodeValue);
      else if (child.nodeType === 1 && !["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"].includes(child.tagName)) walk(child);
    }
  };
  if (node) walk(node);
  return words.join(" ").replace(/\s+/g, " ").trim();
}
