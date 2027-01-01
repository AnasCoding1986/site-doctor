// Draws the check-up and connects the buttons. Text from the checked page is only ever
// shown as text, never as HTML.
import { Checkup } from "./checkup.js";
import { KINDS } from "./checks.js";
import { readAddress, readSample } from "./reader.js";
import { RECORDED_RUN } from "./recorded-run.js";

const byId = (id) => document.getElementById(id);

function make(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name in element) element[name] = value;
    else element.setAttribute(name, value);
  }
  element.append(...children.filter((child) => child !== null));
  return element;
}

const STATUS = { open: "Needs a fix", waiting: "Waiting for you", accepted: "Accepted" };
const AUTHOR = { agent: "Suggested by the fix writer agent", code: "Worked out by code", person: "Written by you", recorded: "From the recorded run, written by Gemini" };

class Page {
  constructor() {
    this.checkup = new Checkup();
    this.editing = null;
    byId("address-form").addEventListener("submit", (event) => {
      event.preventDefault();
      this.byHand(() => this.checkPage({ url: byId("address").value }));
    });
    byId("paste-form").addEventListener("submit", (event) => {
      event.preventDefault();
      this.byHand(async () => this.show(this.checkup.load(byId("paste").value, "Pasted HTML")));
    });
    byId("sample-tea").addEventListener("click", () => this.byHand(() => this.checkPage({ sample: "tea_house" })));
    byId("sample-flat").addEventListener("click", () => this.byHand(() => this.checkPage({ sample: "flat_listing" })));
    byId("recorded-button").addEventListener("click", () => {
      for (const { id, value, reason } of RECORDED_RUN) this.checkup.suggest(id, value, "recorded", reason);
      this.render();
    });
    byId("download-html").addEventListener("click", () => this.download("corrected-page.html", "text/html", this.checkup.fixedHtml()));
    byId("copy-list").addEventListener("click", () => this.copyList());
    byId("download-report").addEventListener("click", () => this.download("site-doctor-report.md", "text/markdown", this.checkup.report()));
    byId("start-over").addEventListener("click", () => {
      this.checkup.clear();
      this.say("");
      this.render();
      byId("address").focus();
    });
    byId("network-url").textContent = new URL("site_doctor", new URL("./", document.baseURI)).href;
    this.render();
  }

  say(text) {
    byId("message").textContent = text;
  }

  /** Run a check-up from a button, then move to the result. The agents never move focus. */
  async byHand(check) {
    this.say("Reading the page…");
    const result = await check();
    if (result.ok) byId("result-heading").focus();
  }

  show(result) {
    this.say(result.ok ? "" : result.reason);
    this.render();
    return result;
  }

  // The operations the agents and the buttons share.

  state() {
    return this.checkup.state();
  }

  async checkPage({ url, sample }) {
    if (!url === !sample) return this.show({ ok: false, reason: "Give a web address or a sample." });
    const read = sample ? await readSample(sample) : await readAddress(url);
    if (!read.ok) return this.show(read);
    const result = this.show(this.checkup.load(read.html, read.url, read.sample));
    return result.ok ? { ok: true, checkup: this.state() } : result;
  }

  suggest(id, value, author, reason, quote) {
    const result = this.checkup.suggest(id, value, author, reason, quote);
    this.render();
    return result;
  }

  flag(id, concern) {
    const result = this.checkup.flag(id, concern);
    this.render();
    return result;
  }

  accept(ids, expectedVersion) {
    const result = this.checkup.accept(ids, expectedVersion);
    this.render();
    return result;
  }

  // Drawing.

  render() {
    const { checkup } = this;
    byId("result").hidden = !checkup.open;
    if (!checkup.open) return;
    const { before, after } = checkup.scores();
    const waiting = checkup.issues.filter((issue) => issue.status === "waiting").length;
    byId("result-address").textContent = checkup.url;
    byId("score-before").textContent = before;
    byId("score-after").textContent = after;
    byId("summary").textContent = checkup.issues.length
      ? `${checkup.issues.length} ${checkup.issues.length === 1 ? "problem" : "problems"} found. ${waiting} ${waiting === 1 ? "fix is" : "fixes are"} waiting for your decision.`
      : "None of the six checks found a problem on this page.";
    byId("script-note").hidden = !checkup.note;
    byId("script-note").textContent = checkup.note;
    byId("recorded").hidden = checkup.sample !== "tea_house" || checkup.issues.some((issue) => issue.fix && issue.fix.author !== "code");
    byId("download-html").hidden = !checkup.issues.some((issue) => issue.status === "accepted");
    byId("copy-list").hidden = byId("download-html").hidden;
    byId("copied").textContent = "";
    byId("issues").replaceChildren(...checkup.issues.map((issue) => this.card(issue)));
  }

  /** Redraw after a button in a card, and keep focus in that card. */
  after(id) {
    this.render();
    byId(`issue-${id}`).focus();
  }

  card(issue) {
    const { id, type, severity, element, fix, status } = issue;
    const card = make("li", { className: `issue ${status}` },
      make("div", { className: "issue-head" },
        make("h3", { id: `issue-${id}`, tabIndex: -1, textContent: KINDS[type].label }),
        make("span", { className: `tag ${severity}`, textContent: severity === "high" ? "High" : "Medium" }),
        make("span", { className: "status", textContent: STATUS[status] })),
      make("p", { textContent: issue.problem }));
    if (element) card.append(make("pre", {}, make("code", { textContent: element.outerHTML.slice(0, 400) })));
    if (type === "missing_alt_text") {
      const source = this.imageAddress(element);
      if (source) card.append(make("p", {}, make("a", { href: source, target: "_blank", rel: "noopener noreferrer", textContent: "Open the picture (new tab)" })));
    }
    if (fix) card.append(this.fixBox(issue));
    if (this.editing === id) card.append(this.editor(issue));
    else if (status === "open") {
      card.append(make("button", { type: "button", className: "plain", textContent: "Write the fix yourself", "aria-label": `Write the fix yourself: ${KINDS[type].label}, problem ${id}`, onclick: () => this.edit(id) }));
    }
    return card;
  }

  imageAddress(image) {
    try {
      const url = new URL(image.getAttribute("src"), this.checkup.url);
      return ["http:", "https:"].includes(url.protocol) ? url.href : null;
    } catch {
      return null;
    }
  }

  fixBox(issue) {
    const { id, type, fix, status } = issue;
    const box = make("div", { className: "fix" },
      make("p", { className: "author", textContent: AUTHOR[fix.author] }),
      make("p", { className: "value" }, type === "low_contrast" ? make("span", { className: "swatch", style: `background:${fix.value}` }) : null,
        fix.value || "(empty: the picture is only decoration)"));
    if (fix.reason) box.append(make("p", { className: "why", textContent: fix.reason }));
    if (fix.proof) {
      const { quote, found } = fix.proof;
      if (found) box.append(make("p", { className: "proof" }, make("strong", { textContent: issue.type === "missing_alt_text" ? "Near the picture, your page says: " : "Your page says: " }), make("q", { textContent: quote })));
      else {
        box.append(make("p", { className: "warning" }, make("strong", { textContent: "No proof: " }),
          quote ? `the agent quoted a line that is not on your page: "${quote}"` : "the agent gave no line from your page for this. Compare it yourself."));
      }
    }
    if (fix.newWords.length) {
      box.append(make("p", { className: "warning" }, make("strong", { textContent: "Not on your page: " }), `${fix.newWords.join(", ")}. Is it true?`));
    }
    if (fix.concern) box.append(make("p", { className: "warning" }, make("strong", { textContent: "Claim checker: " }), fix.concern));
    if (type === "missing_alt_text" && fix.author !== "person") {
      box.append(make("p", { className: "warning", textContent: fix.author === "agent" ? "The agent cannot see the picture. Open it and compare." : "Open the picture and compare." }));
    }
    const label = `${KINDS[type].label}, problem ${id}`;
    const button = (text, className, action) => make("button", { type: "button", className, textContent: text, "aria-label": `${text}: ${label}`, onclick: action });
    const buttons = make("div", { className: "buttons" });
    if (status === "waiting") {
      buttons.append(
        button("Accept", "", () => { this.checkup.accept([id]); this.after(id); }),
        button("Edit", "plain", () => this.edit(id)),
        button("Refuse", "plain", () => { this.checkup.reopen(id); this.after(id); }));
    } else buttons.append(button("Take back", "plain", () => { this.checkup.reopen(id); this.after(id); }));
    box.append(buttons);
    return box;
  }

  edit(id) {
    this.editing = id;
    this.render();
    byId("own-fix").focus();
  }

  editor(issue) {
    const error = make("p", { id: "own-fix-error", className: "error", role: "alert" });
    const input = make("input", { id: "own-fix", type: "text", value: issue.fix ? issue.fix.value : "", "aria-describedby": "own-fix-error" });
    const close = () => { this.editing = null; this.after(issue.id); };
    return make("form", {
      className: "editor",
      onsubmit: (event) => {
        event.preventDefault();
        const result = this.checkup.suggest(issue.id, input.value, "person");
        if (result.ok) close();
        else error.textContent = result.reason;
      },
    },
    make("label", { htmlFor: "own-fix", textContent: KINDS[issue.type].field }), input, error,
    make("div", { className: "buttons" }, make("button", { type: "submit", textContent: "Use this" }), make("button", { type: "button", className: "plain", textContent: "Close", onclick: close })));
  }

  async copyList() {
    const text = this.checkup.fixList();
    try {
      await navigator.clipboard.writeText(text);
      byId("copied").textContent = "Copied. Paste it in a message to whoever edits your website, or follow it yourself.";
    } catch {
      this.download("fix-list.txt", "text/plain", text);
      byId("copied").textContent = "Your browser did not allow copying, so the list was downloaded.";
    }
  }

  download(name, type, text) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    make("a", { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export class App {
  static page = new Page();
}
