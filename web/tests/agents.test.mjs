// Runs the published network in the real runtime with a scripted model. No AI provider is called.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { JSDOM } from "jsdom";
import { ActionRegistry } from "../runtime/actions.js";
import { AgentNetwork, validateNetwork } from "../runtime/kernel.js";
import { buildToolTable, dispatchToolCall } from "../runtime/runner.js";
import { TraceBus } from "../runtime/trace.js";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const BASE = "http://localhost:8080";
const dom = new JSDOM(await read("../index.html"), { url: `${BASE}/` });
globalThis.document = dom.window.document;
globalThis.DOMParser = dom.window.DOMParser;
globalThis.fetch = async (url) => {
  const path = new URL(url).pathname.split("/samples/")[1];
  return new Response(path ? await read(`../samples/${path}`) : JSON.stringify({ ok: true, url: "https://a.com/", html: "<p>Hi</p>" }));
};

const { App } = await import("../js/page.js");
const { registerActions } = await import("../site-actions.js");
const { AssistantMount } = await import("../site.js");
const manifest = JSON.parse(await read("../agent-manifest.json"));
const network = new AgentNetwork(JSON.parse(await read("../site_doctor.network.json")), "site_doctor");
const registry = new ActionRegistry();
registerActions({ register: registry.register.bind(registry, { base: BASE, network: "site_doctor" }) });

const context = (confirm) => ({ network, manifest, actions: registry, baseOrigin: BASE, displayOrigin: "localhost:8080", trace: new TraceBus(), isTop: true, frontMan: "site_doctor", history: [], confirmWebsiteActions: confirm });
const yes = async () => true;
async function call(agent, name, args, confirm = yes) {
  const ctx = context(confirm);
  const table = await buildToolTable(ctx, network.getAgentSpec(agent), [], null);
  const entry = table.toolByName.get(`website_${name}`);
  assert.ok(entry, `${agent} has no ${name}`);
  return dispatchToolCall(ctx, entry, args, null, []);
}

test("the network is valid, and only the front agent can accept, only the writer can write", async () => {
  assert.deepEqual(validateNetwork(network).errors, []);
  const tools = (agent) => network.getAgentSpec(agent).tools;
  assert.ok(!tools("fix_writer").includes("website_accept_fixes") && !tools("claim_checker").includes("website_accept_fixes"));
  assert.ok(!tools("claim_checker").includes("website_suggest_fixes") && !tools("site_doctor").includes("website_suggest_fixes"));
});

test("agents check, write, flag and accept through the page's own rules", async () => {
  let receipt = await call("site_doctor", "check_page", { sample: "tea_house" });
  assert.equal(receipt.result.checkup.score.before, 60);
  receipt = await call("fix_writer", "suggest_fixes", { fixes: [{ issueId: 2, text: "Famous Sylhet Tea House", quote: "Sylhet Tea House", reason: "Names the shop." }, { issueId: 4, text: "click here", quote: "", reason: "x" }] });
  assert.deepEqual(receipt.result.results.map(({ ok }) => ok), [true, false]);
  assert.deepEqual(receipt.result.results[0].newWords, ["famous"]);
  await call("claim_checker", "flag_fix", { issueId: 2, concern: "The page never says famous." });
  assert.match(document.getElementById("issues").textContent, /Claim checker: The page never says famous\./);

  const args = { issueIds: [2], expectedVersion: App.page.checkup.version };
  assert.equal((await call("site_doctor", "accept_fixes", args, async () => false)).status, "cancelled");
  assert.equal(App.page.checkup.find(2).status, "waiting");
  const item = { action: "accept_fixes", origin: BASE, effect: "irreversible", arguments: args };
  assert.match(AssistantMount.dialogContent(item).details["2. No main heading"], /Famous Sylhet Tea House.*Not on your page: famous.*never says famous/);
  assert.ok(AssistantMount.dialogContent({ ...item, arguments: { ...args, expectedVersion: 0 } }).refusal);
  assert.equal((await call("site_doctor", "accept_fixes", args)).result.ok, true);
  assert.equal(document.getElementById("score-after").textContent, "70");
  assert.equal((await call("site_doctor", "check_page", { sample: "flat_listing" })).result.ok, false);
});

test("text from a checked page is never turned into HTML on this page", () => {
  const { checkup } = App.page;
  checkup.clear();
  checkup.load('<body><a href="/x"><img src=x onerror="alert(1)"></a></body>', "https://a.com/");
  App.page.render();
  assert.equal(document.querySelector("#issues img, #issues script"), null);
});

test("other agent sites get one read, and it leaves this page alone", async () => {
  const shared = [];
  (await import("../bridge/bridge-actions.js")).registerActions({ register: (action) => shared.push(action) });
  assert.deepEqual(shared.map(({ name, effect }) => [name, effect]), [["check_page", "read"]]);
  const before = App.page.checkup.version;
  const result = await shared[0].execute({ url: "a.com" });
  assert.equal(result.ok, true);
  assert.ok(result.issues.length > 0);
  assert.equal(App.page.checkup.version, before);
});
