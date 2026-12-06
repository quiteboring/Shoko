import { createServer, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { extname } from "node:path";
import { sources } from "./sources/index.ts";
import { fetchMangadexCover } from "./sources/mangadex-cover.ts";
import type { Chapter, Series } from "./structures/source.ts";
import { TtlCache } from "./utils/cache.ts";
import { matchesQuery } from "./utils/html.ts";

const PORT = Number(process.env.PORT) || 3001;

const searchCache = new TtlCache<Series[]>(10 * 60_000, 300);
const chapterCache = new TtlCache<Chapter[]>(15 * 60_000, 200);

const PUBLIC = new URL("../public/", import.meta.url);
const ROUTES = new Set(["/search", "/title", "/read"]);
const IMAGE_HOSTS: { suffix: string; referer: string }[] = [
  { suffix: "philiascans.org", referer: "https://philiascans.org/" },
  { suffix: "cmzcdn.org", referer: "https://comizy.io/" },
  { suffix: "uploads.mangadex.org", referer: "https://mangadex.org/" },
];
const IMAGE_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0";

function imageHost(hostname: string): { suffix: string; referer: string } | undefined {
  return IMAGE_HOSTS.find(
    (entry) => hostname === entry.suffix || hostname.endsWith(`.${entry.suffix}`),
  );
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
};

function asset(pathname: string) {
  const isPage = pathname === "/" || pathname === "/index.html" || ROUTES.has(pathname);
  const relative = isPage ? "index.html" : decodeURIComponent(pathname).replace(/^\/+/, "");
  const segments = relative.split("/");
  if (!relative || segments.some((part) => !part || part === ".." || part === ".")) return null;
  const type = MIME[extname(relative).toLowerCase()];
  if (!type) return null;
  return { file: new URL(relative, PUBLIC), type };
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");

  try {
    if (req.method !== "GET") return send(res, 405, { error: "method not allowed" });

    let file = null;
    try {
      file = asset(url.pathname);
    } catch {
      file = null;
    }
    if (file) {
      try {
        const body = await readFile(file.file);
        res.writeHead(200, { "Content-Type": file.type, "Cache-Control": "no-store" });
        return res.end(body);
      } catch {
      }
    }

    if (url.pathname === "/img") {
      const target = url.searchParams.get("url") ?? "";
      let parsed: URL;
      try {
        parsed = new URL(target);
      } catch {
        return send(res, 400, { error: "url is required" });
      }
      const proxied = imageHost(parsed.hostname);
      if (parsed.protocol !== "https:" || !proxied) {
        return send(res, 400, { error: "host is not proxied" });
      }
      if (parsed.hostname === "uploads.mangadex.org") {
        try {
          const cover = await fetchMangadexCover(parsed.href);
          res.writeHead(200, {
            "Content-Type": cover.type,
            "Cache-Control": "public, max-age=86400",
          });
          return res.end(cover.data);
        } catch {
          return send(res, 404, { error: "image unavailable" });
        }
      }
      const upstream = await fetch(parsed, {
        headers: {
          "User-Agent": IMAGE_UA,
          Accept: "image/*,*/*;q=0.8",
          Referer: proxied.referer,
        },
        signal: AbortSignal.timeout(60_000),
      });
      if (!upstream.ok || !upstream.body) return send(res, 404, { error: "image unavailable" });
      res.writeHead(200, {
        "Content-Type": upstream.headers.get("content-type") ?? "application/octet-stream",
        "Cache-Control": "public, max-age=86400",
      });
      const body = Readable.fromWeb(upstream.body as any);
      body.on("error", () => res.destroy());
      res.on("close", () => body.destroy());
      body.pipe(res);
      return;
    }

    if (url.pathname === "/api/sources") {
      return send(res, 200, sources.map(({ id, name }) => ({ id, name })));
    }

    if (url.pathname === "/api/search") {
      const query = (url.searchParams.get("q") ?? "").trim();
      if (query.length < 2 || query.length > 100) {
        return send(res, 400, { error: "search needs 2-100 characters" });
      }
      const requested = (url.searchParams.get("sites") ?? "").split(",").filter(Boolean);
      const chosen = requested.length ? sources.filter((source) => requested.includes(source.id)) : sources;
      if (!chosen.length) return send(res, 400, { error: "no known source selected" });

      const queryKey = query.replace(/\s+/g, " ").toLowerCase();
      const groups = await Promise.all(
        chosen.map(async (source) => {
          try {
            const results = await searchCache.load(
              JSON.stringify([source.id, queryKey]),
              () => source.search(query),
            );
            return {
              id: source.id,
              name: source.name,
              results: results.filter(
                (hit) =>
                  matchesQuery(hit.title, query) ||
                  (hit.altTitles ?? []).some((alt) => matchesQuery(alt, query)),
              ),
            };
          } catch (error) {
            return { id: source.id, name: source.name, results: [], error: message(error) };
          }
        }),
      );
      return send(res, 200, groups);
    }

    if (url.pathname === "/api/chapters") {
      const target = resolve(res, url);
      if (!target) return;
      try {
        const chapters = await chapterCache.load(
          JSON.stringify([target.source.id, target.ref]),
          () => target.source.chapters(target.ref),
        );
        return send(res, 200, {
          id: target.source.id,
          name: target.source.name,
          chapters,
        });
      } catch (error) {
        return send(res, 502, { error: `${target.source.name}: ${message(error)}` });
      }
    }

    if (url.pathname === "/api/pages") {
      const target = resolve(res, url);
      if (!target) return;
      try {
        return send(res, 200, {
          id: target.source.id,
          name: target.source.name,
          pages: await target.source.pages(target.ref),
        });
      } catch (error) {
        return send(res, 502, { error: `${target.source.name}: ${message(error)}` });
      }
    }

    return send(res, 404, { error: "not found" });
  } catch (error) {
    console.error(error);
    return send(res, 500, { error: message(error) });
  }
});

server.listen(PORT, () => {
  console.log(`Shoko manga index on http://localhost:${PORT}`);
});

function resolve(res: ServerResponse, url: URL): { source: (typeof sources)[number]; ref: string } | null {
  const source = sources.find((candidate) => candidate.id === url.searchParams.get("site"));
  const ref = url.searchParams.get("url") ?? "";
  if (!source || !ref) {
    send(res, 400, { error: "site and url are required" });
    return null;
  }
  if (ref.length > 500 || !source.owns(ref)) {
    send(res, 400, { error: `url does not belong to ${source.name}` });
    return null;
  }
  return { source, ref };
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : "unknown error";
}
