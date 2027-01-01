// One check-up: the page, its problems, the suggested fixes and a person's decisions.
// The buttons on the page and the agents call the same methods, so both follow one set
// of rules. Nothing here touches the screen.
import { analyzePage, KINDS, parsePage, scoreOf, visibleText } from "./checks.js";
import { applyFix, quoteOnPage, readableColour, refuse, wordsNotOnPage } from "./fixes.js";

const MAX_HTML = 2_000_000;
const MAX_LISTED = 40;
const LITTLE_TEXT = 50; // characters
const SCRIPT_NOTE = "This address sends almost no text. Scripts seem to build the page in the browser, so these problems and the score may be wrong. Open the page, copy its finished HTML and paste it here instead.";
const WORDS_CHECKED = new Set(["missing_h1", "empty_h1", "missing_meta_description", "poor_link_text"]);
const QUOTED = new Set([...WORDS_CHECKED, "missing_alt_text"]);

const cut = (text, length) => (text.length > length ? `${text.slice(0, length)}…` : text);
const clean = (text) => text.replace(/\s+/g, " ").trim();

export class Checkup {
  constructor() {
    this.version = 0;
    this.clear();
  }

  clear() {
    this.version += 1;
    this.html = "";
    this.url = "";
    this.sample = null;
    this.issues = [];
    this.text = "";
    this.note = "";
  }

  get open() {
    return this.html !== "";
  }

  /** Start a check-up. Refuses while accepted fixes would be lost. */
  load(html, url, sample = null) {
    if (this.issues.some((issue) => issue.status === "accepted")) {
      return { ok: false, reason: 'The open check-up has accepted fixes, and a new one would lose them. Press "Start over" on the page first.' };
    }
    if (typeof html !== "string" || !html.trim()) return { ok: false, reason: "The page is empty." };
    if (html.length > MAX_HTML) return { ok: false, reason: "The page is larger than 2 MB." };
    const page = parsePage(html);
    this.clear();
    this.html = html;
    this.url = url;
    this.sample = sample;
    this.title = clean(page.title);
    this.headings = [...page.querySelectorAll("h1, h2")].map((h) => clean(h.textContent)).filter(Boolean).slice(0, 10);
    this.text = visibleText(page.body);
    if (this.text.length < LITTLE_TEXT && page.querySelector("script")) this.note = SCRIPT_NOTE;
    // Every word the site's owner already wrote, for the check on new words.
    const written = [...page.querySelectorAll("[alt], [title], [aria-label], meta[content]")].flatMap((e) =>
      ["alt", "title", "aria-label", "content"].map((name) => e.getAttribute(name) || ""));
    this.written = [this.title, this.text, ...written].join(" ");
    this.issues = analyzePage(page).map((issue) => ({ ...issue, status: "open", fix: null }));
    this.scoreBefore = scoreOf(this.issues);
    for (const issue of this.issues) {
      if (issue.type === "low_contrast") this.suggest(issue.id, readableColour(issue.element), "code", "The closest colour that is easy to read, worked out by code.");
    }
    return { ok: true };
  }

  find(id) {
    return this.issues.find((issue) => issue.id === id);
  }

  /** Put words forward as a fix. It waits for a person, or is refused with the reason. */
  suggest(id, value, author, reason = "", quote = "") {
    const issue = this.find(id);
    if (!issue) return { ok: false, reason: `There is no problem number ${id}.` };
    if (issue.status === "accepted") return { ok: false, reason: `The fix for problem ${id} is already accepted.` };
    const words = typeof value === "string" ? clean(value) : value;
    const problem = refuse(issue, words);
    if (problem) return { ok: false, reason: `Refused, because ${problem}.` };
    const newWords = WORDS_CHECKED.has(issue.type) && author !== "person" ? wordsNotOnPage(words, this.written) : [];
    issue.fix = { value: words, author, reason: clean(reason), newWords, concern: "", proof: null };
    if (author === "agent" && QUOTED.has(issue.type)) {
      const line = clean(quote);
      issue.fix.proof = { quote: line, found: line !== "" && quoteOnPage(line, this.written) };
    }
    issue.status = "waiting";
    this.version += 1;
    return { ok: true, newWords, ...(issue.fix.proof && { quoteIsOnPage: issue.fix.proof.found }) };
  }

  /** Attach the claim checker's doubt to a waiting fix. */
  flag(id, concern) {
    const issue = this.find(id);
    if (!issue || issue.status !== "waiting") return { ok: false, reason: `Problem ${id} has no fix waiting for a decision.` };
    issue.fix.concern = clean(concern);
    this.version += 1;
    return { ok: true };
  }

  /** Why these fixes cannot be accepted now, or null. Changes nothing. */
  refuseAccept(ids, expectedVersion) {
    if (!ids.length) return "No fix was named.";
    if (expectedVersion !== undefined && expectedVersion !== this.version) return "The check-up changed since it was read. Read it again.";
    const missing = ids.find((id) => this.find(id)?.status !== "waiting");
    return missing === undefined ? null : `Problem ${missing} has no fix waiting for a decision.`;
  }

  accept(ids, expectedVersion) {
    const reason = this.refuseAccept(ids, expectedVersion);
    if (reason) return { ok: false, reason };
    for (const id of ids) this.find(id).status = "accepted";
    this.version += 1;
    return { ok: true, accepted: ids, score: this.scores() };
  }

  /** Refuse a waiting fix, or take back an accepted one. */
  reopen(id) {
    const issue = this.find(id);
    if (!issue || issue.status === "open") return { ok: false, reason: `Problem ${id} has no fix.` };
    issue.status = issue.status === "accepted" ? "waiting" : "open";
    if (issue.status === "open") issue.fix = null;
    this.version += 1;
    return { ok: true };
  }

  /** The page with only the accepted fixes in it. */
  fixedPage() {
    const page = parsePage(this.html);
    // The same HTML always gives the same problems in the same order.
    const fresh = analyzePage(page);
    for (const issue of this.issues) {
      if (issue.status === "accepted") applyFix(page, fresh[issue.id - 1], issue.fix.value);
    }
    return page;
  }

  fixedHtml() {
    return `<!doctype html>\n${this.fixedPage().documentElement.outerHTML}\n`;
  }

  /** The score now, and the score when the corrected page goes through the same checks. */
  scores() {
    return { before: this.scoreBefore, after: scoreOf(analyzePage(this.fixedPage())) };
  }

  /** What an agent or a reader needs to know about one problem. */
  describe(issue) {
    const { element } = issue;
    const details = {
      id: issue.id, type: issue.type, severity: issue.severity, problem: issue.problem, status: issue.status,
      element: element ? cut(element.outerHTML, 400) : "(not on the page)",
    };
    if (element && ["missing_alt_text", "poor_link_text"].includes(issue.type)) {
      let around = element.parentElement;
      while (around && around.parentElement && visibleText(around).length < 40) around = around.parentElement;
      details.textAround = cut(visibleText(around), 240);
    }
    if (issue.fix) {
      details.fix = { text: issue.fix.value, writtenBy: issue.fix.author, wordsNotOnPage: issue.fix.newWords };
      if (issue.fix.proof) Object.assign(details.fix, { quote: issue.fix.proof.quote, quoteIsOnPage: issue.fix.proof.found });
      if (issue.fix.concern) details.fix.concern = issue.fix.concern;
    }
    return details;
  }

  state() {
    if (!this.open) return { open: false, version: this.version, note: "No page has been checked yet." };
    return {
      open: true,
      version: this.version,
      page: { address: this.url, title: this.title, headings: this.headings, text: cut(this.text, 2000) },
      score: this.scores(),
      ...(this.note && { warning: this.note }),
      problems: this.issues.length,
      notListed: Math.max(0, this.issues.length - MAX_LISTED),
      issues: this.issues.slice(0, MAX_LISTED).map((issue) => this.describe(issue)),
    };
  }

  /** The accepted fixes in plain words, for someone who edits the site without HTML. */
  fixList() {
    const lines = [`Fixes for ${this.url}`, ""];
    for (const { type, element, fix, status } of this.issues) {
      if (status !== "accepted") continue;
      let about = "";
      if (type === "missing_alt_text") about = ` (${cut(element.getAttribute("src") || "picture", 80)})`;
      else if (type === "poor_link_text") about = ` that goes to ${cut(element.getAttribute("href"), 80)}`;
      else if (type === "low_contrast") about = ` "${cut(visibleText(element), 60)}"`;
      const empty = "Leave it empty and mark the picture as decoration";
      lines.push(`- ${KINDS[type].where}${about}:`, `  ${fix.value || empty}`, "");
    }
    lines.push("Each fix was accepted by a person in Site Doctor.", "");
    return lines.join("\n");
  }

  report() {
    const { before, after } = this.scores();
    const code = (text) => `\`${text.replace(/`/g, "'")}\``;
    const lines = ["# Site Doctor report", "", `Page: ${this.url}`, "", `Score: ${before}/100 now, ${after}/100 with the accepted fixes`, ""];
    if (this.note) lines.push(this.note, "");
    for (const issue of this.issues) {
      lines.push(`## ${issue.id}. ${KINDS[issue.type].label} (${issue.severity})`, "", issue.problem, "");
      if (issue.element) lines.push(`Found in: ${code(cut(clean(issue.element.outerHTML), 300))}`, "");
      if (issue.status === "accepted") lines.push(`Accepted fix: ${code(issue.fix.value)}`, "");
      else lines.push("No fix accepted.", "");
    }
    lines.push("Passing these checks does not prove WCAG compliance.", "");
    return lines.join("\n");
  }
}
