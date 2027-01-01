// Serves the site on this computer with the page reader and the headers in vercel.json.
// Run: npm run dev -- 8080
import { createReadStream, readFileSync } from "node:fs";
import { stat } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import read from "../api/read.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.argv[2] || 8080);
const { headers: rules } = JSON.parse(readFileSync(path.join(root, "vercel.json"), "utf8"));
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
};

http.createServer(async (request, response) => {
  const pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
  for (const { source, headers } of rules) {
    if (new RegExp(`^${source}$`).test(pathname)) for (const { key, value } of headers) response.setHeader(key, value);
  }
  if (pathname === "/api/read") return read(request, response);
  const file = path.join(root, pathname.endsWith("/") ? `${pathname}index.html` : pathname);
  const found = file.startsWith(root + path.sep) && await stat(file).catch(() => null);
  if (!found || !found.isFile()) {
    response.statusCode = 404;
    return response.end("Not found");
  }
  response.setHeader("Content-Type", TYPES[path.extname(file)] || "application/octet-stream");
  return createReadStream(file).pipe(response);
}).listen(port, "127.0.0.1", () => console.log(`http://localhost:${port}/`));
