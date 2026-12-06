import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Asset } from "./assets.ts";
import { accepts, compress } from "./compress.ts";

const NOSNIFF = "nosniff";

function etagMatches(header: string | string[] | undefined, etag: string): boolean {
  if (!header) return false;
  const value = Array.isArray(header) ? header.join(",") : header;
  return value.split(",").some((part) => {
    const candidate = part.trim();
    return candidate === etag || candidate === "*";
  });
}

export async function sendJson(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  body: unknown,
  cacheControl = "no-store",
): Promise<void> {
  if (res.writableEnded || res.destroyed) return;

  const payload = Buffer.from(JSON.stringify(body));
  const etag = 'W/"' + createHash("sha1").update(payload).digest("base64url") + '"';
  const headers: Record<string, string | number> = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": cacheControl,
    "X-Content-Type-Options": NOSNIFF,
    Vary: "Accept-Encoding",
    ETag: etag,
  };

  if (status === 200 && etagMatches(req.headers["if-none-match"], etag)) {
    res.writeHead(304, { ETag: etag, "Cache-Control": cacheControl, Vary: "Accept-Encoding" });
    res.end();
    return;
  }

  const encoded = await compress(req, payload);
  if (res.writableEnded || res.destroyed) return;
  if (encoded.encoding) headers["Content-Encoding"] = encoded.encoding;
  headers["Content-Length"] = encoded.body.length;
  res.writeHead(status, headers);
  res.end(encoded.body);
}

export function sendAsset(
  req: IncomingMessage,
  res: ServerResponse,
  asset: Asset,
  cacheControl: string,
): void {
  if (res.writableEnded || res.destroyed) return;

  const headers: Record<string, string | number> = {
    "Content-Type": asset.type,
    "Cache-Control": cacheControl,
    "X-Content-Type-Options": NOSNIFF,
    ETag: asset.etag,
  };

  if (etagMatches(req.headers["if-none-match"], asset.etag)) {
    res.writeHead(304, {
      ETag: asset.etag,
      "Cache-Control": cacheControl,
      Vary: "Accept-Encoding",
    });
    res.end();
    return;
  }

  let payload = asset.body;
  let encoding: string | null = null;
  if (asset.brotli && accepts(req, "br") && asset.brotli.length < asset.body.length) {
    payload = asset.brotli;
    encoding = "br";
  } else if (asset.gzip && accepts(req, "gzip") && asset.gzip.length < asset.body.length) {
    payload = asset.gzip;
    encoding = "gzip";
  }

  headers.Vary = "Accept-Encoding";
  if (encoding) headers["Content-Encoding"] = encoding;
  headers["Content-Length"] = payload.length;
  res.writeHead(200, headers);
  res.end(payload);
}
