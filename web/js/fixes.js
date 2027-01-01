// Turns a few words into a fix, and refuses words that would not solve the problem.
//
// Nobody, person or model, writes HTML here. They give the words, and this code puts
// them in the one place the problem is about. So a fix cannot touch a link address, a
// script or anything else on the page, whatever the page or the model says.
import { inlineColours, isVague, MIN_CONTRAST, ratio } from "./checks.js";

const LIMITS = {
  missing_alt_text: [0, 125],
  missing_h1: [3, 120],
  empty_h1: [3, 120],
  missing_meta_description: [50, 160],
  poor_link_text: [3, 80],
};

/** Why these words are refused, or null when they solve the problem. */
export function refuse(issue, value) {
  const { type, element } = issue;
  if (typeof value !== "string") return "it is not text";
  if (/[<>]/.test(value)) return "it holds HTML, and only plain words are allowed";
  if (type === "missing_lang") {
    return /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(value) ? null : 'it is not a language code such as "en" or "bn"';
  }
  if (type === "low_contrast") {
    const contrast = ratio(value, inlineColours(element).background);
    if (contrast === null) return "it is not a hex colour such as #555555";
    return contrast >= MIN_CONTRAST ? null : `its contrast is ${contrast.toFixed(1)}:1, and the minimum is ${MIN_CONTRAST}:1`;
  }
  const [least, most] = LIMITS[type];
  if (value.length < least) return `it is shorter than ${least} characters`;
  if (value.length > most) return `it is ${value.length} characters, and the limit is ${most}`;
  if (type === "poor_link_text" && isVague(value)) return "it still does not say where the link goes";
  if (type === "missing_alt_text" && /^(image|photo|picture|img|graphic)$|\.(jpe?g|png|gif|webp|svg|avif)$/i.test(value)) {
    return "it is a file name or a word such as \"image\", not a description";
  }
  return null;
}

/** Write accepted words into a parsed page. Changes one attribute or one piece of text. */
export function applyFix(page, issue, value) {
  const { type, element } = issue;
  if (type === "missing_alt_text") element.setAttribute("alt", value);
  else if (type === "empty_h1") element.textContent = value;
  else if (type === "missing_h1") {
    const heading = page.createElement("h1");
    heading.textContent = value;
    page.body.prepend(heading);
  } else if (type === "missing_meta_description") {
    const meta = element || page.createElement("meta");
    meta.setAttribute("name", "description");
    meta.setAttribute("content", value);
    if (!element) page.head.append(meta);
  } else if (type === "poor_link_text") {
    if (element.children.length || element.hasAttribute("aria-label")) element.setAttribute("aria-label", value);
    else element.textContent = value;
  } else if (type === "missing_lang") page.documentElement.setAttribute("lang", value);
  else if (type === "low_contrast") {
    element.setAttribute("style", element.getAttribute("style").replace(/(^|;)(\s*color\s*:\s*)[^;!]+/i, `$1$2${value}`));
  }
}

/** The closest darker (or lighter) text colour that reaches the minimum contrast. */
export function readableColour(element) {
  const { text, background } = inlineColours(element);
  const digits = text.replace("#", "");
  const start = (digits.length === 3 ? [...digits].map((d) => d + d) : digits.match(/../g)).map((pair) => parseInt(pair, 16));
  const towards = (end) => {
    for (let step = 1; step <= 50; step += 1) {
      const colour = `#${start.map((c) => Math.round(c + (end - c) * (step / 50)).toString(16).padStart(2, "0")).join("")}`;
      if (ratio(colour, background) >= MIN_CONTRAST) return { colour, step };
    }
    return null;
  };
  const options = [towards(0), towards(255)].filter(Boolean).sort((a, b) => a.step - b.step);
  return options[0].colour;
}

// Words that add no claim of their own.
const NEUTRAL = new Set(("a about all an and any are as at be by can contact description download explore find for from get has have home how in info "
  + "information into is it its learn main more of on or our out page read see site that the their them this to us view visit we website welcome "
  + "what when where which who will with you your").split(" "));

/**
 * Does the page really hold this line? An agent has to quote the line it worked from, and
 * a model can make up a quote too. Case, spaces and the style of quote marks may differ.
 */
export function quoteOnPage(quote, pageText) {
  const plain = (text) => text.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();
  const line = plain(quote).replace(/^["']+|["']+$/g, "");
  return line.length >= 3 && plain(pageText).includes(line);
}

const stem = (word) => word.replace(/(?<=\p{L}{3})(ing|ed|es|s)$/u, "").replace(/(?<=\p{L}{3})e$/u, "");

/**
 * Words and numbers in a fix that the page never uses. A model can pass every other
 * check and still call a shop "famous", so a person gets to see exactly these words.
 */
export function wordsNotOnPage(value, pageText) {
  const split = (text) => text.toLowerCase().match(/\p{N}[\p{N}.,:]*\p{N}|[\p{L}\p{M}\p{N}]+/gu) || [];
  const known = new Set(split(pageText).map(stem));
  return [...new Set(split(value))].filter((word) => !NEUTRAL.has(word) && !known.has(stem(word)));
}
