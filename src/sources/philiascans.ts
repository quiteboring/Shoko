import { getJson } from "../utils/http.ts";
import { dedupe, hostOf } from "../utils/html.ts";
import type { Chapter, Series, Source } from "../structures/source.ts";

const BASE = "https://philiascans.org";
const API = `${BASE}/api`;
const CLIENT = { "x-philia-client": "web-v1" };

type PhiliaSeries = {
  slug: string;
  title: string;
  coverImageUrl?: string | null;
  type?: string | null;
  status?: string | null;
};

type PhiliaChapter = {
  number: string;
  slug: string;
  lang?: string | null;
  coinPrice?: number | null;
  earlyAccessUntil?: string | null;
  title?: string | null;
};

export function parsePhiliaSearch(items: PhiliaSeries[] = []): Series[] {
  return dedupe(
    items.flatMap((item) => {
      if (!item?.slug || !item.title) return [];
      return [
        {
          site: "philiascans",
          siteName: "Philia Scans",
          title: item.title,
          url: `${BASE}/series/${item.slug}`,
          cover: item.coverImageUrl ? new URL(item.coverImageUrl, BASE).href : undefined,
          meta: item.status ? item.status.replace(/_/g, " ").toLowerCase() : undefined,
          type: item.type?.toLowerCase() || undefined,
        },
      ];
    }),
  );
}

export function parsePhiliaChapters(items: PhiliaChapter[] = [], slug: string): Chapter[] {
  const chapters = items.flatMap((item) => {
    if (!item?.slug || !item.number) return [];
    const locked =
      (item.coinPrice ?? 0) > 0 ||
      (item.earlyAccessUntil ? new Date(item.earlyAccessUntil).getTime() > Date.now() : false);
    const lang = item.lang ?? "en";
    return [
      {
        site: "philiascans",
        title: `Chapter ${item.number}`,
        url: `${BASE}/series/${slug}/${item.slug}?lang=${lang}`,
        meta: locked ? "Locked behind a paywall" : item.title || undefined,
        external: true,
        locked: locked || undefined,
      },
    ];
  });
  return dedupe(chapters);
}

export const philiascans: Source = {
  id: "philiascans",
  name: "Philia Scans",
  async search(query) {
    const data = await getJson(
      `${API}/manga?q=${encodeURIComponent(query)}&perPage=24&orderby=relevance`,
      CLIENT,
    );
    return parsePhiliaSearch(data.items ?? []);
  },
  async chapters(ref) {
    const slug = new URL(ref).pathname.split("/").filter(Boolean).pop();
    if (!slug) throw new Error("no series slug in the link");
    const data = await getJson(`${API}/manga/${slug}/chapters?lang=en`, CLIENT);
    return parsePhiliaChapters(data.items ?? [], slug);
  },
  async pages() {
    throw new Error("Philiascans chapters open in their own reader — use the chapter link");
  },
  owns: (ref) => hostOf(ref) === "philiascans.org",
};
