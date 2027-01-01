import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { JSDOM } from "jsdom";
import { Checkup } from "../js/checkup.js";
import { RECORDED_RUN } from "../js/recorded-run.js";

globalThis.DOMParser = new JSDOM().window.DOMParser;
const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const TEA = await read("../samples/tea-house.html");

const open = (html) => {
  const checkup = new Checkup();
  assert.equal(checkup.load(html, "https://example.com/").ok, true);
  return checkup;
};
const types = (checkup) => checkup.issues.map((issue) => issue.type);

test("finds the same six problems and score as the GitHub Action's recorded run", () => {
  const checkup = open(TEA);
  assert.deepEqual(types(checkup), ["missing_alt_text", "missing_h1", "missing_meta_description", "poor_link_text", "missing_lang", "low_contrast"]);
  assert.deepEqual(checkup.scores(), { before: 60, after: 60 });
});

test("accepts good pages, decorative images and named links", () => {
  const checkup = open(`<html lang="bn"><head><meta name="Description" content="x"></head><body><h1><img src="l.png" alt="Logo"></h1>
    <img src="a.png" alt=""><img src="b.png" role="presentation"><a href="/x" aria-label="Plans">here</a><p style="color:#000;background:#fff">x</p></body></html>`);
  assert.deepEqual(types(checkup), []);
  assert.equal(checkup.scores().after, 100);
});

test("marks the claim a real model made up, and nothing else in that run", () => {
  const checkup = open(TEA);
  for (const { id, value } of RECORDED_RUN) assert.equal(checkup.suggest(id, value, "recorded").ok, true, `fix ${id}`);
  assert.deepEqual(checkup.issues.flatMap((issue) => issue.fix.newWords), ["famous"]);
});

test("marks numbers the page never states, in Bangla too", () => {
  const checkup = open("<body><p>আমরা ৩টি ফ্ল্যাট বিক্রি করি। Price 9,500,000 taka.</p></body>");
  const id = checkup.issues.find((issue) => issue.type === "missing_h1").id;
  assert.deepEqual(checkup.suggest(id, "আমরা ৫টি ফ্ল্যাট বিক্রি করি", "agent").newWords, ["৫টি"]);
  assert.deepEqual(checkup.suggest(id, "Price 8,500,000 taka", "agent").newWords, ["8,500,000"]);
  assert.deepEqual(checkup.suggest(id, "Price 9,500,000 taka", "agent").newWords, []);
});

test("refuses words that do not solve the problem", () => {
  const checkup = open(TEA);
  const refused = [[1, "photo1.png"], [1, "Image"], [1, "x".repeat(126)], [2, "<b>Tea</b>"], [3, "Tea."], [4, "Read more"], [5, "English"], [6, "#999"], [6, "red;position:fixed"], [99, "x"]];
  for (const [id, value] of refused) assert.equal(checkup.suggest(id, value, "agent").ok, false, `${id}: ${value}`);
  assert.equal(checkup.find(2).status, "open");
});

test("only accepted fixes reach the page, and nothing else on it changes", () => {
  const checkup = open(TEA);
  for (const { id, value } of RECORDED_RUN) checkup.suggest(id, value, "recorded");
  assert.ok(!checkup.fixedHtml().includes("famous"));
  assert.equal(checkup.accept([2, 4], checkup.version - 1).ok, false, "a stale version is refused");
  assert.equal(checkup.accept([2, 4], checkup.version).ok, true);
  const html = checkup.fixedHtml();
  assert.ok(html.includes("<h1>Sylhet Tea House</h1>") && html.includes('<a href="/menu">view our menu</a>'));
  assert.ok(!html.includes("famous") && !html.includes('lang="en"'));
  assert.deepEqual(checkup.scores(), { before: 60, after: 75 });
  assert.equal(checkup.load("<p>x</p>", "x").ok, false, "accepted fixes are not lost");
  assert.equal(checkup.accept([1, 3, 5, 6]).ok, true);
  assert.equal(checkup.scores().after, 100);
  checkup.reopen(2);
  assert.equal(checkup.scores().after, 90);
});

test("a fix cannot add a tag, an attribute or a script", () => {
  const checkup = open('<body><a href="/safe"><b>here</b></a></body>');
  const link = checkup.issues.find((issue) => issue.type === "poor_link_text").id;
  checkup.suggest(link, '" onclick="alert(1)', "agent");
  checkup.accept([link]);
  const fixed = checkup.fixedPage().querySelector("a");
  assert.deepEqual(fixed.getAttributeNames().sort(), ["aria-label", "href"]);
  assert.equal(fixed.getAttribute("href"), "/safe");
});

test("code suggests a readable colour and keeps the rest of the style", () => {
  const checkup = open('<p style="background-color:#fff; color:#aaa; padding:4px">x</p>');
  const issue = checkup.issues.find((found) => found.type === "low_contrast");
  assert.equal(issue.status, "waiting");
  checkup.accept([issue.id]);
  const style = checkup.fixedPage().querySelector("p").getAttribute("style");
  assert.ok(style.startsWith("background-color:#fff;") && style.endsWith("; padding:4px"), style);
  assert.ok(!checkup.fixedPage().querySelector("p").getAttribute("style").includes("#aaa"));
});

test("does not mark another form of a word on the page", () => {
  const { newWords } = open(TEA).suggest(3, "Sylhet Tea House serves seven-layer tea and fresh snacks, and is famous.", "agent");
  assert.deepEqual(newWords, ["famous"]);
});

test("shows the line a fix is based on, and catches a made-up quote", () => {
  const checkup = open(TEA);
  assert.equal(checkup.suggest(2, "Sylhet Tea House", "agent", "", "  sylhet tea   HOUSE ").quoteIsOnPage, true);
  assert.equal(checkup.suggest(2, "Sylhet Tea House", "agent", "", "Voted best tea in Sylhet").quoteIsOnPage, false);
  assert.equal(checkup.suggest(2, "Sylhet Tea House", "agent", "", "").quoteIsOnPage, false);
  assert.equal(checkup.suggest(2, "Sylhet Tea House", "person").quoteIsOnPage, undefined);
  assert.equal(checkup.suggest(5, "en", "agent", "", "").quoteIsOnPage, undefined);
});

test("the fix list holds only accepted fixes, in plain words", () => {
  const checkup = open(TEA);
  checkup.suggest(2, "Sylhet Tea House", "person");
  checkup.suggest(4, "See our menu", "person");
  checkup.suggest(5, "en", "person");
  checkup.accept([2, 4]);
  const list = checkup.fixList();
  assert.match(list, /Heading 1:\n {2}Sylhet Tea House/);
  assert.match(list, /that goes to \/menu:\n {2}See our menu/);
  assert.doesNotMatch(list, /language|<|>/);
});

test("warns when scripts build the page, and only then", () => {
  const shell = open('<html lang="en"><head><title>App</title><script src="/app.js"></script></head><body><div id="root"></div></body></html>');
  assert.match(shell.state().warning, /almost no text/);
  assert.match(shell.report(), /almost no text/);
  assert.equal(open(TEA).state().warning, undefined);
});

test("both samples can reach 100", async () => {
  const checkup = open(await read("../samples/flat-listing.html"));
  const words = { missing_alt_text: "Living room with a balcony door", empty_h1: "Flat 4B, Hillside Court", missing_lang: "en", poor_link_text: "Floor plan of flat 4B", missing_meta_description: "Three-bedroom flat on the fourth floor with a south-facing balcony, lift and generator." };
  for (const issue of checkup.issues) if (words[issue.type]) assert.equal(checkup.suggest(issue.id, words[issue.type], "person").ok, true, issue.type);
  checkup.accept(checkup.issues.map((issue) => issue.id));
  assert.equal(checkup.scores().after, 100);
});
