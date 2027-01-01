import assert from "node:assert/strict";
import { Readable } from "node:stream";
import test from "node:test";
import { isPublicAddress, readPage } from "../api/read.js";

const answer = (status, headers, body = "") => Object.assign(Readable.from([Buffer.from(body)]), { statusCode: status, headers });
const PUBLIC = async () => [{ address: "93.184.215.14", family: 4 }];
const html = { "content-type": "text/html; charset=utf-8" };

test("knows private addresses", () => {
  for (const address of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "::", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "64:ff9b::7f00:1", "2002:7f00:1::", "nonsense"]) {
    assert.equal(isPublicAddress(address), false, address);
  }
  for (const address of ["93.184.215.14", "2606:4700::1111"]) assert.equal(isPublicAddress(address), true, address);
});

test("refuses addresses it should not open, without a request", async () => {
  const never = async () => assert.fail("a request was made");
  for (const url of ["file:///etc/passwd", "ftp://a.com", "http://127.0.0.1/", "http://2130706433/", "http://[::1]/", "https://a.com:8443/", "https://u:p@a.com/", "nope"]) {
    assert.equal((await readPage(url, { lookup: PUBLIC, fetchOne: never })).ok, false, url);
  }
  const inside = async () => [{ address: "93.184.215.14", family: 4 }, { address: "10.0.0.1", family: 4 }];
  assert.equal((await readPage("https://a.com/", { lookup: inside, fetchOne: never })).ok, false);
});

test("checks every redirect again", async () => {
  const seen = [];
  const lookup = async (host) => [{ address: host === "inside.test" ? "192.168.0.5" : "93.184.215.14", family: 4 }];
  const fetchOne = async (url) => { seen.push(url.href); return answer(302, { location: "http://inside.test/admin" }); };
  assert.equal((await readPage("https://a.com/", { lookup, fetchOne })).ok, false);
  assert.deepEqual(seen, ["https://a.com/"]);
});

test("returns a page after a redirect, and refuses other files, errors and large pages", async () => {
  const pages = { "/": answer(301, { location: "/home" }), "/home": answer(200, html, "<p>চা</p>"), "/a.pdf": answer(200, { "content-type": "application/pdf" }), "/gone": answer(404, html), "/big": answer(200, html, "x".repeat(2_000_001)) };
  const options = { lookup: PUBLIC, fetchOne: async (url) => pages[url.pathname] };
  assert.deepEqual(await readPage("https://a.com/", options), { ok: true, url: "https://a.com/home", html: "<p>চা</p>" });
  for (const path of ["a.pdf", "gone", "big"]) assert.equal((await readPage(`https://a.com/${path}`, options)).ok, false, path);
});
