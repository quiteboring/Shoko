import { success, warn } from "./logger.ts";
import { RespClient } from "./resp.ts";

export type CacheRecord<T> = {
  value: T;
  fetchedAt: number;
  freshUntil: number;
};

export type CacheWrite = {
  kind: string;
  key: string;
  value: unknown;
  ttlMs: number;
  staleMs: number;
};

const CONNECT_RETRY_MS = 30_000;
const READ_BUDGET_MS = 400;
const CONNECT_BUDGET_MS = 800;
const FLUSH_MS = 50;
const FLUSH_MAX = 200;
const PREFIX = "shoko:";

const SET_SCRIPT =
  "for i = 1, #KEYS do local ttl = tonumber(ARGV[i * 2]) " +
  "if ttl and ttl > 0 then redis.call('SET', KEYS[i], ARGV[i * 2 - 1], 'PX', ttl) end end " +
  "return #KEYS";

const URL_TEXT = (process.env.REDIS_URL ?? "").trim();

let client: RespClient | null = null;
let connecting: Promise<RespClient | null> | null = null;
let disabledUntil = 0;
let lastFailure: string | null = null;

const writes = new Map<string, CacheWrite>();
let flushTimer: NodeJS.Timeout | null = null;
let flushing: Promise<void> | null = null;

export function redisConfigured(): boolean {
  return URL_TEXT.length > 0;
}

export async function cacheGet<T>(kind: string, key: string): Promise<CacheRecord<T> | null> {
  try {
    const instance = await connection();
    if (!instance) return null;

    const raw = await withDeadline(instance.send(["GET", redisKey(kind, key)]), READ_BUDGET_MS);
    return typeof raw === "string" ? decode<T>(raw) : null;
  } catch (error) {
    noteFailure(error);
    return null;
  }
}

export async function cacheGetMany<T>(
  kind: string,
  keys: string[],
): Promise<Map<string, CacheRecord<T>>> {
  const found = new Map<string, CacheRecord<T>>();
  if (!keys.length) return found;

  try {
    const instance = await connection();
    if (!instance) return found;

    const reply = await withDeadline(
      instance.send(["MGET", ...keys.map((key) => redisKey(kind, key))]),
      READ_BUDGET_MS,
    );
    if (!Array.isArray(reply)) return found;

    for (let index = 0; index < keys.length; index++) {
      const raw = reply[index];
      if (typeof raw !== "string") continue;
      const record = decode<T>(raw);
      if (record) found.set(keys[index], record);
    }
  } catch (error) {
    noteFailure(error);
  }
  return found;
}

export function queueWrite(write: CacheWrite): void {
  if (!URL_TEXT) return;

  writes.set(write.kind + "\u0000" + write.key, write);
  if (writes.size >= FLUSH_MAX) {
    void flushWrites();
    return;
  }
  if (!flushTimer) {
    flushTimer = setTimeout(() => {
      flushTimer = null;
      void flushWrites();
    }, FLUSH_MS);
    flushTimer.unref();
  }
}

export async function shutdownRedis(): Promise<void> {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (flushing) await flushing.catch(() => {});
  if (writes.size) await flushWrites();

  const instance = client;
  client = null;
  connecting = null;
  instance?.close();
}

async function connection(): Promise<RespClient | null> {
  if (!URL_TEXT) return null;
  if (client?.connected) return client;
  if (Date.now() < disabledUntil) return null;

  if (!connecting) {
    connecting = openClient().finally(() => {
      connecting = null;
    });
  }
  return withDeadline(connecting, CONNECT_BUDGET_MS);
}

async function openClient(): Promise<RespClient | null> {
  try {
    const instance = new RespClient(URL_TEXT);
    await instance.open();
    client = instance;
    disabledUntil = 0;
    lastFailure = null;
    success("[redis] cache ready: " + instance.host);
    return instance;
  } catch (error) {
    noteFailure(error);
    warn("[redis] persistence disabled, memory cache only: " + lastFailure);
    disabledUntil = Date.now() + CONNECT_RETRY_MS;
    client = null;
    return null;
  }
}

async function flushWrites(): Promise<void> {
  if (flushing) return flushing;

  const batch = [...writes.values()];
  writes.clear();
  if (!batch.length) return;

  flushing = (async () => {
    const instance = await connection();
    if (!instance) return;

    const now = Date.now();
    const entries: Array<{ key: string; value: string; ttl: number }> = [];
    for (const write of batch) {
      const ttl = write.ttlMs + write.staleMs;
      if (ttl <= 0) continue;
      entries.push({
        key: redisKey(write.kind, write.key),
        value: encode(write.value, now, now + write.ttlMs),
        ttl,
      });
    }
    if (!entries.length) return;

    const args = entries.flatMap((entry) => [entry.value, String(entry.ttl)]);
    try {
      await instance.send([
        "EVAL",
        SET_SCRIPT,
        String(entries.length),
        ...entries.map((entry) => entry.key),
        ...args,
      ]);
    } catch {
      await Promise.all(
        entries.map((entry) =>
          instance.send(["SET", entry.key, entry.value, "PX", String(entry.ttl)]),
        ),
      );
    }
  })()
    .catch((error: unknown) => {
      noteFailure(error);
    })
    .finally(() => {
      flushing = null;
      if (writes.size && !flushTimer) {
        flushTimer = setTimeout(() => {
          flushTimer = null;
          void flushWrites();
        }, FLUSH_MS);
        flushTimer.unref();
      }
    });

  return flushing;
}

function redisKey(kind: string, key: string): string {
  return PREFIX + kind + ":" + key;
}

function encode(value: unknown, fetchedAt: number, freshUntil: number): string {
  return JSON.stringify({ v: value, f: fetchedAt, u: freshUntil });
}

function decode<T>(raw: string): CacheRecord<T> | null {
  try {
    const parsed = JSON.parse(raw) as { v?: unknown; f?: number; u?: number };
    if (!parsed || typeof parsed.u !== "number") return null;
    return {
      value: parsed.v as T,
      fetchedAt: typeof parsed.f === "number" ? parsed.f : 0,
      freshUntil: parsed.u,
    };
  } catch {
    return null;
  }
}

function noteFailure(error: unknown): void {
  lastFailure = error instanceof Error ? error.message : String(error);
  if (lastFailure.length > 300) lastFailure = lastFailure.slice(0, 300);
}

function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    timer.unref();
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}
