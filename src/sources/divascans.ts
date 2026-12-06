import * as cheerio from "cheerio";
import { getHtml } from "../utils/http.ts";
import type { Chapter, Series, Source } from "../structures/source.ts";
import { dedupe, hostOf } from "../utils/html.ts";

const BASE = "https://divascans.org";
const CHAPTER_PATH = /^\/series\/comic\/[^/]+\/chapter\/([\d.]+)$/;

type DivaSeries = {
  title: string;
  slug: string;
  urlSlug?: string;
  coverImage?: string | null;
  status?: string | null;
  type?: string | null;
};

export function parseDivaSearch(data: { series?: DivaSeries[] }): Series[] {
  return dedupe(
    (data.series ?? []).flatMap((series) => {
      const slug = series.urlSlug || series.slug;
      if (!slug) return [];
      return [
        {
          site: "divascans",
          siteName: "DivaScans",
          title: series.title,
          url: `${BASE}/series/${slug}`,
          cover: series.coverImage ? new URL(series.coverImage, BASE).href : undefined,
          meta:
            [series.type?.toLowerCase(), series.status?.toLowerCase()]
              .filter(Boolean)
              .join(" · ") || undefined,
          type: series.type?.toLowerCase() || undefined,
        },
      ];
    }),
  );
}

export function parseDivaChapters(html: string): Chapter[] {
  const $ = cheerio.load(html);
  const locks = divaChapterLocks(html);
  const items: Chapter[] = [];
  $("a[href*='/chapter/']").each((_, anchor) => {
    const href = $(anchor).attr("href") ?? "";
    const number = href.match(CHAPTER_PATH)?.[1];
    if (!number) return;
    items.push({
      site: "divascans",
      title: `Chapter ${number}`,
      url: new URL(href, BASE).href,
      locked: locks.get(number) || undefined,
    });
  });
  return dedupe(items);
}

function divaChapterLocks(html: string): Map<string, boolean> {
  const text = html.replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  const marker = '"chapters":[';
  const start = text.indexOf(marker);
  if (start === -1) return new Map();
  const open = text.indexOf("[", start);
  let depth = 0;
  let end = -1;
  let inString = false;
  let escaped = false;
  for (let i = open; i < text.length; i++) {
    const char = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "[") depth++;
    else if (char === "]" && --depth === 0) {
      end = i + 1;
      break;
    }
  }
  if (end === -1) return new Map();
  try {
    const list: unknown = JSON.parse(text.slice(open, end));
    if (!Array.isArray(list)) return new Map();
    const locks = new Map<string, boolean>();
    for (const chapter of list) {
      if (!chapter || typeof chapter !== "object") continue;
      const entry = chapter as { number?: unknown; isLocked?: unknown };
      if (typeof entry.number === "number")
        locks.set(String(entry.number), entry.isLocked === true);
    }
    return locks;
  } catch {
    return new Map();
  }
}

export function parseDivaPages(html: string): string[] {
  const text = html.replace(/\\"/g, '"');
  const re =
    /"pageNumber":(\d+),"kind":"([A-Z_]+)","isRedacted":(?:true|false),"imageUrl":"(https:\/\/media\.divascans\.org\/[^"]+)"/g;
  const pages = new Map<number, string>();
  for (const match of text.matchAll(re)) {
    if (match[2] !== "CONTENT") continue;
    const page = Number(match[1]);
    if (!pages.has(page)) pages.set(page, match[3]);
  }
  return [...pages.entries()].sort((a, b) => a[0] - b[0]).map(([, url]) => url);
}

export const divascans: Source = {
  id: "divascans",
  name: "DivaScans",
  async search(query) {
    const data = await getHtml(`${BASE}/api/search?q=${encodeURIComponent(query)}`);
    return parseDivaSearch(JSON.parse(data));
  },
  async chapters(ref) {
    return parseDivaChapters(await getHtml(ref));
  },
  async pages(ref) {
    const html = await getHtml(ref);
    if (/"isUnlocked":false,"isLocked":true/.test(html.replace(/\\"/g, '"'))) {
      throw new Error("chapter is locked behind a paywall");
    }
    return parseDivaPages(html);
  },
  owns: (ref) => hostOf(ref) === "divascans.org",
};
