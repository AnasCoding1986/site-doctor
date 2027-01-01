// Fetches one public web page for the check-up, because a browser may not read another
// site directly. It runs no agent and calls no model.
//
// Anyone can send it an address, so it only opens public web servers: it looks the name
// up itself, refuses private addresses, connects to the address it checked, and does the
// same again for every redirect.
import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import zlib from "node:zlib";

const MAX_BYTES = 2_000_000;
const MAX_REDIRECTS = 4;
const TIMEOUT_MS = 10_000;

const blocked = new net.BlockList();
for (const [address, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
]) blocked.addSubnet(address, bits, "ipv4");

const publicV6 = new net.BlockList();
publicV6.addSubnet("2000::", 3, "ipv6");
// Ranges inside 2000::/3 that can lead to a private IPv4 address or are only for documents.
const blockedV6 = new net.BlockList();
for (const [address, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]]) blockedV6.addSubnet(address, bits, "ipv6");

export function isPublicAddress(address) {
  if (net.isIPv4(address)) return !blocked.check(address, "ipv4");
  if (net.isIPv6(address)) return publicV6.check(address, "ipv6") && !blockedV6.check(address, "ipv6");
  return false;
}

class Refused extends Error {}

export function checkUrl(text) {
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new Refused("That is not a web address.");
  }
  if (!["http:", "https:"].includes(url.protocol)) throw new Refused("Only http and https pages can be checked.");
  if (url.username || url.password) throw new Refused("Addresses with a user name or password are not opened.");
  if (url.port) throw new Refused("Only the standard web ports are opened.");
  return url;
}

async function publicAddressOf(url, lookup) {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  let found;
  try {
    found = net.isIP(host) ? [{ address: host, family: net.isIP(host) }] : await lookup(host, { all: true });
  } catch {
    throw new Refused("No site was found at that address.");
  }
  if (!found.length || found.some(({ address }) => !isPublicAddress(address))) {
    throw new Refused("That address is not on the public web.");
  }
  return found[0];
}

function get(url, target, signal) {
  return new Promise((resolve, reject) => {
    const client = url.protocol === "https:" ? https : http;
    const request = client.get(url, {
      signal,
      agent: false,
      headers: { "User-Agent": "SiteDoctor/2.0", Accept: "text/html,application/xhtml+xml", "Accept-Encoding": "gzip, br" },
      // Connect to the address that was checked, not to a second lookup's answer.
      lookup: (host, options, done) => (options.all ? done(null, [target]) : done(null, target.address, target.family)),
    }, resolve);
    request.on("error", reject);
  });
}

async function readBody(response) {
  const encoding = response.headers["content-encoding"];
  const unzip = { gzip: zlib.createGunzip, br: zlib.createBrotliDecompress, deflate: zlib.createInflate }[encoding];
  const stream = unzip ? response.pipe(unzip()) : response;
  response.on("error", (error) => stream.destroy(error));
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > MAX_BYTES) {
      response.destroy();
      throw new Refused("The page is larger than 2 MB.");
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function decode(body, type) {
  const named = /charset=["']?([\w-]+)/i.exec(type) || /<meta[^>]+charset=["']?([\w-]+)/i.exec(body.subarray(0, 2048).toString("latin1"));
  try {
    return new TextDecoder(named ? named[1] : "utf-8").decode(body);
  } catch {
    return new TextDecoder("utf-8").decode(body);
  }
}

/** Return {ok, url, html}, or {ok: false, reason}. */
export async function readPage(text, { lookup = dns.lookup, fetchOne = get } = {}) {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    let url = checkUrl(text);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const response = await fetchOne(url, await publicAddressOf(url, lookup), signal);
      const { statusCode: status, headers } = response;
      if (status >= 300 && status < 400 && headers.location) {
        response.destroy();
        url = checkUrl(new URL(headers.location, url).href);
        continue;
      }
      if (status !== 200) {
        response.destroy();
        throw new Refused(`The site answered with status ${status}. Some sites block automated readers. You can paste the page's HTML instead.`);
      }
      const type = headers["content-type"] || "text/html";
      if (!type.includes("html")) {
        response.destroy();
        throw new Refused("That address is not a web page.");
      }
      return { ok: true, url: url.href, html: decode(await readBody(response), type) };
    }
    throw new Refused("The site redirected too many times.");
  } catch (error) {
    if (error instanceof Refused) return { ok: false, reason: error.message };
    if (signal.aborted) return { ok: false, reason: "The site took too long to answer." };
    return { ok: false, reason: "The site did not open." };
  }
}

export default async function handler(request, response) {
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  const send = (status, body) => {
    response.statusCode = status;
    response.end(JSON.stringify(body));
  };
  if (request.method !== "GET") return send(405, { ok: false, reason: "Use GET." });
  // Only this site's own pages use the reader. Browsers set this header themselves.
  if (!["same-origin", undefined].includes(request.headers["sec-fetch-site"])) return send(403, { ok: false, reason: "Only Site Doctor's own page can use this reader." });
  const address = new URL(request.url, "http://localhost").searchParams.get("url") || "";
  if (address.length > 2000) return send(400, { ok: false, reason: "That address is too long." });
  return send(200, await readPage(address));
}
