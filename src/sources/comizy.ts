import * as cheerio from "cheerio";
import { getHtml, getJson } from "../utils/http.ts";
import { dedupe, hostOf } from "../utils/html.ts";
import type { Chapter, Series, Source } from "../structures/source.ts";

const BASE = "https://comizy.io";
const API = "https://api.comizy.io";

type ComizyAlt = { name?: string | null } | string;

function escapeRegex(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function altTitles(item: {
  name?: string | null;
  altName?: string | null;
  altNames?: ComizyAlt[] | null;
}): string[] | undefined {
  const titles = (item.altNames ?? [])
    .map((alt) => (typeof alt === "string" ? alt : alt?.name))
    .filter((alt): alt is string => !!alt);
  if (item.altName && !titles.includes(item.altName)) titles.unshift(item.altName);
  const padded = item.name ? new RegExp(`^${escapeRegex(item.name)}\\s*[-\\u2013\\u2014:]`) : null;
  const kept = padded ? titles.filter((alt) => !padded.test(alt)) : titles;
  return kept.length ? kept : undefined;
}

export type ComizySearchItem = {
  name?: string | null;
  url?: string | null;
  cover?: string | null;
  status?: string | null;
  altName?: string | null;
  altNames?: ComizyAlt[] | null;
  alt_names?: ComizyAlt[] | null;
  latest_chapters?: { name?: string | null }[] | null;
};

export function parseComizySearch(data: any): Series[] {
  const items: ComizySearchItem[] = data?.data?.items ?? [];
  return dedupe(
    items.flatMap((item) => {
      if (!item?.url || !item?.name) return [];
      const latest = item.latest_chapters?.[0]?.name;
      return [
        {
          site: "comizy",
          siteName: "Comizy",
          title: item.name,
          url: new URL(item.url, BASE).href,
          cover: item.cover || undefined,
          meta: item.status ? item.status.toLowerCase() : undefined,
          latest: latest || undefined,
          altTitles: altTitles({ ...item, altNames: item.altNames ?? item.alt_names }),
        },
      ];
    }),
  );
}

export type ComizyManga = {
  id?: string | null;
  name?: string | null;
  url?: string | null;
  type?: unknown;
  altName?: string | null;
  altNames?: ComizyAlt[] | null;
  chapters?: { name?: string | null; url?: string | null }[] | null;
};

export function parseComizyManga(html: string): ComizyManga | null {
  return nextData(html)?.props?.pageProps?.initialManga ?? null;
}

export function parseComizyChapters(html: string): Chapter[] {
  const manga = parseComizyManga(html);
  return (manga?.chapters ?? []).flatMap((chapter) => {
    if (!chapter?.url || !chapter?.name) return [];
    return [
      {
        site: "comizy",
        title: chapter.name,
        url: new URL(chapter.url, BASE).href,
      },
    ];
  });
}

export function parseComizyPages(html: string): string[] {
  const data = nextData(html);
  const chapter = data?.props?.pageProps?.initialChapter;
  return (chapter?.images ?? []).filter((url: unknown): url is string => typeof url === "string");
}

function nextData(html: string): any {
  const $ = cheerio.load(html);
  const raw = $("script#__NEXT_DATA__").first().html();
  if (!raw) throw new Error("comizy page did not include its data payload");
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("comizy page data could not be parsed");
  }
}

export const comizy: Source = {
  id: "comizy",
  name: "Comizy",
  async search(query) {
    return parseComizySearch(
      await getJson(`${API}/titles/search?q=${encodeURIComponent(query)}&limit=50`),
    );
  },
  async chapters(ref) {
    const manga = parseComizyManga(await getHtml(ref));
    if (!manga?.id) throw new Error("could not read this series on comizy.io");
    const data = await getJson(`${API}/titles/${manga.id}/chapters`);
    const chapters = (data?.data?.chapters ?? []).flatMap(
      (chapter: { url?: string | null; name?: string | null }) => {
        if (!chapter?.url || !chapter?.name) return [];
        return [
          {
            site: "comizy",
            title: chapter.name,
            url: new URL(chapter.url, BASE).href,
          },
        ];
      },
    );
    if (!chapters.length) throw new Error("could not read this series on comizy.io");
    return dedupe(chapters);
  },
  async pages(ref) {
    const pages = parseComizyPages(await getHtml(ref));
    if (!pages.length) throw new Error("this chapter has no readable pages on comizy.io");
    return pages;
  },
  owns: (ref) => hostOf(ref) === "comizy.io",
};
