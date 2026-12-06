import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { sources } from "./sources/index.ts";
import { fetchMangadexCover } from "./sources/mangadex-cover.ts";
import type { Chapter, Series } from "./structures/source.ts";
import { assetPath, loadAsset } from "./utils/assets.ts";
import { redisConfigured, shutdownRedis } from "./utils/redis.ts";
import { matchesQuery } from "./utils/html.ts";
import { enrichSeriesMatches, type SearchGroup } from "./utils/identity.ts";
import { error as logError, success } from "./utils/logger.ts";
import { rateLimit } from "./utils/ratelimit.ts";
import { sendAsset, sendJson } from "./utils/respond.ts";
import { LayeredStore } from "./utils/store.ts";

const PORT = Number(process.env.PORT) || 3001;
const API_LIMIT = Number(process.env.API_RATE_LIMIT ?? 240);
const IMAGE_LIMIT = Number(process.env.IMAGE_RATE_LIMIT ?? 1200);

const SEARCH_CACHE = "public, max-age=60, stale-while-revalidate=600";
const CHAPTER_CACHE = "public, max-age=120, stale-while-revalidate=600";
const PAGES_CACHE = "public, max-age=3600, stale-while-revalidate=86400";
const IMAGE_CACHE = "public, max-age=604800, immutable";

const DAY = 24 * 3600_000;

const search = new LayeredStore<Series[]>({
  name: "search",
  ttlMs: 10 * 60_000,
  staleMs: DAY,
  memoryEntries: 600,
});

const responses = new LayeredStore<SearchGroup[]>({
  name: "search-response",
  ttlMs: 5 * 60_000,
  staleMs: DAY,
  memoryEntries: 150,
  persist: (groups) => groups.every((group) => !group.error),
});

const chapters = new LayeredStore<Chapter[]>({
  name: "chapters",
  ttlMs: 15 * 60_000,
  staleMs: 7 * DAY,
  memoryEntries: 400,
});

const pages = new LayeredStore<string[]>({
  name: "pages",
  ttlMs: 6 * 3600_000,
  staleMs: 30 * DAY,
  memoryEntries: 1200,
});

const IMAGE_HOSTS: { suffix: string; referer: string }[] = [
  { suffix: "philiascans.org", referer: "https://philiascans.org/" },
  { suffix: "cmzcdn.org", referer: "https://comizy.io/" },
  { suffix: "uploads.mangadex.org", referer: "https://mangadex.org/" },
];
const IMAGE_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0";

function imageHost(hostname: string): { suffix: string; referer: string } | undefined {
  return IMAGE_HOSTS.find(
    (entry) => hostname === entry.suffix || hostname.endsWith("." + entry.suffix),
  );
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");

  try {
    if (req.method !== "GET") {
      res.setHeader("Allow", "GET");
      return sendJson(req, res, 405, { error: "method not allowed" });
    }

    const relative = assetPath(url.pathname);
    if (relative) {
      const asset = await loadAsset(relative);
      if (asset) {
        const revalidate = /\.(html|js|css)$/i.test(relative);
        const cacheControl = revalidate ? "no-cache" : "public, max-age=86400";
        return sendAsset(req, res, asset, cacheControl);
      }
    }

    if ((url.pathname === "/img" || url.pathname.startsWith("/api/")) && !sameOrigin(req)) {
      return sendJson(req, res, 403, { error: "forbidden" });
    }

    if (url.pathname === "/img") {
      if (throttled(req, res, IMAGE_LIMIT, "image")) return;

      const target = url.searchParams.get("url") ?? "";
      let parsed: URL;
      try {
        parsed = new URL(target);
      } catch {
        return sendJson(req, res, 400, { error: "url is required" });
      }
      const proxied = imageHost(parsed.hostname);
      if (parsed.protocol !== "https:" || !proxied) {
        return sendJson(req, res, 400, { error: "host is not proxied" });
      }

      if (parsed.hostname === "uploads.mangadex.org") {
        try {
          const cover = await fetchMangadexCover(parsed.href);
          res.writeHead(200, {
            "Content-Type": cover.type,
            "Content-Length": cover.data.length,
            "Cache-Control": IMAGE_CACHE,
            "X-Content-Type-Options": "nosniff",
          });
          return res.end(cover.data);
        } catch {
          return sendJson(req, res, 404, { error: "image unavailable" });
        }
      }

      const upstream = await fetch(parsed, {
        headers: {
          "User-Agent": IMAGE_UA,
          Accept: "image/*,*/*;q=0.8",
          "Accept-Encoding": "identity",
          Referer: proxied.referer,
        },
        signal: AbortSignal.timeout(60_000),
      });
      if (!upstream.ok || !upstream.body) {
        await upstream.body?.cancel().catch(() => {});
        return sendJson(req, res, 404, { error: "image unavailable" });
      }

      const headers: Record<string, string> = {
        "Content-Type": upstream.headers.get("content-type") ?? "application/octet-stream",
        "Cache-Control": IMAGE_CACHE,
        "X-Content-Type-Options": "nosniff",
      };
      const length = upstream.headers.get("content-length");
      if (length) headers["Content-Length"] = length;
      res.writeHead(200, headers);

      const body = Readable.fromWeb(upstream.body as any);
      body.on("error", () => res.destroy());
      res.on("close", () => body.destroy());
      body.pipe(res);
      return;
    }

    if (throttled(req, res, API_LIMIT, "api")) return;

    if (url.pathname === "/api/sources") {
      return sendJson(
        req,
        res,
        200,
        sources.map(({ id, name }) => ({ id, name })),
        "public, max-age=3600",
      );
    }

    if (url.pathname === "/api/search") {
      const query = (url.searchParams.get("q") ?? "").trim();
      if (query.length < 2 || query.length > 100) {
        return sendJson(req, res, 400, { error: "search needs 2-100 characters" });
      }
      const requested = (url.searchParams.get("sites") ?? "").split(",").filter(Boolean);
      const defaults = sources.filter((source) => source.id === "comizy");
      const chosen = requested.length
        ? sources.filter((source) => requested.includes(source.id))
        : defaults.length
          ? defaults
          : sources;
      if (!chosen.length) return sendJson(req, res, 400, { error: "no known source selected" });

      const queryKey = query.replace(/\s+/g, " ").toLowerCase();
      const cacheKey = "v2|" + queryKey + "|" + chosen.map((source) => source.id).join(",");

      const groups = await responses.load(cacheKey, async () => {
        await search.prefetch(chosen.map((source) => JSON.stringify([source.id, queryKey])));

        const collected: SearchGroup[] = await Promise.all(
          chosen.map(async (source) => {
            try {
              const results = await search.load(JSON.stringify([source.id, queryKey]), () =>
                source.search(query),
              );
              return {
                id: source.id,
                name: source.name,
                results: results
                  .filter(
                    (hit) =>
                      matchesQuery(hit.title, query) ||
                      (hit.altTitles ?? []).some((alt) => matchesQuery(alt, query)),
                  )
                  .map((hit) => ({
                    ...hit,
                    altTitles: hit.altTitles ? [...hit.altTitles] : undefined,
                    authors: hit.authors ? [...hit.authors] : undefined,
                    mergeKey: undefined,
                  })),
              };
            } catch (error) {
              return { id: source.id, name: source.name, results: [], error: message(error) };
            }
          }),
        );
        await enrichSeriesMatches(collected);
        return collected;
      });

      return sendJson(req, res, 200, groups, SEARCH_CACHE);
    }

    if (url.pathname === "/api/chapters") {
      const target = await resolveTarget(req, res, url);
      if (!target) return;
      try {
        const list = await chapters.load(JSON.stringify([target.source.id, target.ref]), () =>
          target.source.chapters(target.ref),
        );
        return sendJson(
          req,
          res,
          200,
          { id: target.source.id, name: target.source.name, chapters: list },
          CHAPTER_CACHE,
        );
      } catch (error) {
        return sendJson(req, res, 502, { error: target.source.name + ": " + message(error) });
      }
    }

    if (url.pathname === "/api/pages") {
      const target = await resolveTarget(req, res, url);
      if (!target) return;
      try {
        const list = await pages.load(JSON.stringify([target.source.id, target.ref]), () =>
          target.source.pages(target.ref),
        );
        return sendJson(
          req,
          res,
          200,
          { id: target.source.id, name: target.source.name, pages: list },
          PAGES_CACHE,
        );
      } catch (error) {
        return sendJson(req, res, 502, { error: target.source.name + ": " + message(error) });
      }
    }

    return sendJson(req, res, 404, { error: "not found" });
  } catch (error) {
    logError(error instanceof Error ? error : String(error));
    if (!res.headersSent) {
      await sendJson(req, res, 500, { error: message(error) }).catch(() => {});
    }
    if (!res.writableEnded) res.destroy();
  }
});

server.listen(PORT, () => {
  const persistence = redisConfigured() ? "redis cache enabled" : "memory cache only";
  success("manga index on http://localhost:" + PORT + " (" + persistence + ")");
});

let closing = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    if (closing) return;
    closing = true;
    server.close(() => {
      void shutdownRedis().finally(() => process.exit(0));
    });
    server.closeIdleConnections();
    setTimeout(() => {
      server.closeAllConnections();
      void shutdownRedis().finally(() => process.exit(0));
    }, 8_000).unref();
  });
}

function sameOrigin(req: IncomingMessage): boolean {
  const site = req.headers["sec-fetch-site"];
  const value = Array.isArray(site) ? site[0] : site;
  if (value) return value === "same-origin";

  const host = req.headers.host;
  const source = req.headers.origin ?? req.headers.referer;
  if (!host || !source) return false;
  try {
    return new URL(source).host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

function throttled(
  req: IncomingMessage,
  res: ServerResponse,
  limit: number,
  scope: string,
): boolean {
  const verdict = rateLimit(req, limit, scope);
  if (verdict.ok) {
    res.setHeader("RateLimit-Remaining", String(verdict.remaining));
    return false;
  }
  res.setHeader("Retry-After", String(verdict.retryAfter));
  void sendJson(req, res, 429, { error: "too many requests" }).catch(() => {});
  return true;
}

async function resolveTarget(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<{ source: (typeof sources)[number]; ref: string } | null> {
  const source = sources.find((candidate) => candidate.id === url.searchParams.get("site"));
  const ref = url.searchParams.get("url") ?? "";
  if (!source || !ref) {
    await sendJson(req, res, 400, { error: "site and url are required" });
    return null;
  }
  if (ref.length > 500 || !source.owns(ref)) {
    await sendJson(req, res, 400, { error: "url does not belong to " + source.name });
    return null;
  }
  return { source, ref };
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : "unknown error";
}
