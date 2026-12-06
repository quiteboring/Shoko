import type { IncomingMessage } from "node:http";

type Bucket = { tokens: number; updated: number; max: number };

export type Verdict = { ok: boolean; remaining: number; retryAfter: number };

const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 50_000;
let sweptAt = Date.now();

export function rateLimit(req: IncomingMessage, limitPerMinute: number, scope: string): Verdict {
  if (!limitPerMinute || limitPerMinute < 1) {
    return { ok: true, remaining: 0, retryAfter: 0 };
  }

  const now = Date.now();
  sweep(now);

  const key = scope + ":" + clientIp(req);
  const bucket = buckets.get(key) ?? { tokens: limitPerMinute, updated: now, max: limitPerMinute };
  const perMs = limitPerMinute / 60_000;
  bucket.tokens = Math.min(limitPerMinute, bucket.tokens + (now - bucket.updated) * perMs);
  bucket.updated = now;

  if (bucket.tokens < 1) {
    buckets.set(key, bucket);
    return {
      ok: false,
      remaining: 0,
      retryAfter: Math.max(1, Math.ceil((1 - bucket.tokens) / perMs / 1000)),
    };
  }

  bucket.tokens -= 1;
  buckets.set(key, bucket);
  return { ok: true, remaining: Math.floor(bucket.tokens), retryAfter: 0 };
}

function clientIp(req: IncomingMessage): string {
  if (process.env.TRUST_PROXY !== "0") {
    const forwarded = req.headers["x-forwarded-for"];
    const value = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    const first = value?.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.socket.remoteAddress ?? "unknown";
}

function sweep(now: number): void {
  if (now - sweptAt < 60_000) return;
  sweptAt = now;
  if (buckets.size > MAX_BUCKETS) {
    buckets.clear();
    return;
  }
  for (const [key, bucket] of buckets) {
    if (bucket.tokens >= bucket.max) buckets.delete(key);
  }
}
