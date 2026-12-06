import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

const PUBLIC = new URL("../../public/", import.meta.url);
const ROUTES = new Set(["/search", "/title", "/read"]);

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
};

export type Asset = {
  body: Buffer;
  type: string;
  etag: string;
  gzip: Buffer | null;
  brotli: Buffer | null;
};

const cache = new Map<string, Promise<Asset | null>>();

export function assetPath(pathname: string): string | null {
  const isPage = pathname === "/" || pathname === "/index.html" || ROUTES.has(pathname);
  let relative: string;
  try {
    relative = isPage ? "index.html" : decodeURIComponent(pathname).replace(/^\/+/, "");
  } catch {
    return null;
  }
  const segments = relative.split("/");
  if (!relative || segments.some((part) => !part || part === ".." || part === ".")) return null;
  if (!MIME[extname(relative).toLowerCase()]) return null;
  return relative;
}

export function loadAsset(relative: string): Promise<Asset | null> {
  const hit = cache.get(relative);
  if (hit) return hit;

  const pending = (async (): Promise<Asset> => {
    const body = await readFile(new URL(relative, PUBLIC));
    const type = MIME[extname(relative).toLowerCase()] ?? "application/octet-stream";
    const compressible = /^(text\/|application\/json|image\/svg)/.test(type);
    return {
      body,
      type,
      etag: 'W/"' + createHash("sha1").update(body).digest("base64url") + '"',
      gzip: compressible ? gzipSync(body, { level: 9 }) : null,
      brotli: compressible
        ? brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } })
        : null,
    };
  })().catch(() => null);

  cache.set(relative, pending);
  return pending;
}
