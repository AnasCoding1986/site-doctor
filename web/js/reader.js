// Gets a page's HTML: one of the samples, or a public page through this site's reader.
// A browser may not read another site's page directly, so api/read.js fetches it.

export const SAMPLES = {
  tea_house: { title: "Tea shop", path: "samples/tea-house.html" },
  flat_listing: { title: "Flat listing", path: "samples/flat-listing.html" },
};

const ROOT = new URL("../", import.meta.url);

/** Return {ok, url, html} or {ok: false, reason}. */
export async function readSample(name) {
  if (!Object.hasOwn(SAMPLES, name)) return { ok: false, reason: "There is no sample with that name." };
  const url = new URL(SAMPLES[name].path, ROOT).href;
  const response = await fetch(url);
  if (!response.ok) return { ok: false, reason: "The sample page did not open." };
  return { ok: true, url, html: await response.text(), sample: name };
}

export async function readAddress(address) {
  let url;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(address.trim()) ? address.trim() : `https://${address.trim()}`);
  } catch {
    return { ok: false, reason: "That is not a web address." };
  }
  if (!["http:", "https:"].includes(url.protocol)) return { ok: false, reason: "Only http and https pages can be checked." };
  let response;
  try {
    response = await fetch(new URL(`api/read?url=${encodeURIComponent(url.href)}`, ROOT));
  } catch {
    return { ok: false, reason: "The page reader did not answer. Paste the page's HTML instead." };
  }
  const answer = await response.json().catch(() => null);
  return answer || { ok: false, reason: "The page reader is not available. Paste the page's HTML instead." };
}
