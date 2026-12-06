import type { IncomingMessage } from "node:http";
import { brotliCompress, constants, gzip } from "node:zlib";
import { promisify } from "node:util";

const brotliAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

const MIN_BYTES = 1_024;

export type EncodedBody = { body: Buffer; encoding: string | null };

export function accepts(req: IncomingMessage, encoding: string): boolean {
  const header = req.headers["accept-encoding"];
  const value = Array.isArray(header) ? header.join(",") : header;
  if (!value) return false;
  let wildcard = false;
  for (const part of value.toLowerCase().split(",")) {
    const [name, ...params] = part.trim().split(";");
    const quality = params.map((param) => param.trim()).find((param) => param.startsWith("q="));
    const allowed = !quality || Number(quality.slice(2)) > 0;
    if (name.trim() === encoding) return allowed;
    if (name.trim() === "*" && allowed) wildcard = true;
  }
  return wildcard;
}

export async function compress(
  req: IncomingMessage,
  body: Buffer,
  minBytes = MIN_BYTES,
): Promise<EncodedBody> {
  if (body.length < minBytes) return { body, encoding: null };

  if (accepts(req, "br")) {
    const encoded = await brotliAsync(body, {
      params: {
        [constants.BROTLI_PARAM_QUALITY]: 4,
        [constants.BROTLI_PARAM_SIZE_HINT]: body.length,
      },
    });
    if (encoded.length < body.length) return { body: encoded, encoding: "br" };
  }
  if (accepts(req, "gzip")) {
    const encoded = await gzipAsync(body, { level: 6 });
    if (encoded.length < body.length) return { body: encoded, encoding: "gzip" };
  }
  return { body, encoding: null };
}
