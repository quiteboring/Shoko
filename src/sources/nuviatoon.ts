import { getJson } from "../utils/http.ts";
import { dedupe, hostOf } from "../utils/html.ts";
import type { Chapter, Series, Source } from "../structures/source.ts";

const BASE = "https://nuviatoon.org";
const API = `${BASE}/api`;

type NuviSeries = {
  kind?: string | null;
  slug?: string | null;
  title?: string | null;
  type?: string | null;
  seriesStatus?: string | null;
  coverThumbUrl?: string | null;
  coverUrl?: string | null;
};

export function parseNuviSearch(items: NuviSeries[] = []): Series[] {
  return dedupe(
    items.flatMap((item) => {
      const kind = item.kind === "novel" ? "novels" : "comics";
      if (!item?.slug || !item.title) return [];
      return [
        {
          site: "nuviatoon",
          siteName: "Nuviatoon",
          title: item.title,
          url: `${BASE}/${kind}/${item.slug}`,
          cover: item.coverThumbUrl || item.coverUrl || undefined,
          meta: item.seriesStatus ? item.seriesStatus.toLowerCase() : undefined,
          type: item.type ? item.type.toLowerCase() : undefined,
        },
      ];
    }),
  );
}

type NuviChapter = {
  id?: string | null;
  number?: number | string | null;
  title?: string | null;
  priceCoins?: number | null;
};

export function parseNuviChapters(
  items: NuviChapter[] = [],
  kind: string,
  slug: string,
): Chapter[] {
  const chapters = items.flatMap((item) => {
    if (item?.number === undefined || item.number === null) return [];
    const locked = (item.priceCoins ?? 0) > 0;
    const external = kind === "novels" || locked;
    return [
      {
        site: "nuviatoon",
        title: `Chapter ${item.number}`,
        meta: locked ? "Locked behind a paywall" : item.title || undefined,
        url: `${BASE}/${kind}/${slug}/chapter/${item.number}`,
        external: external || undefined,
        locked: locked || undefined,
      },
    ];
  });
  return dedupe(chapters);
}

export const nuviatoon: Source = {
  id: "nuviatoon",
  name: "Nuviatoon",
  async search(query) {
    const [comics, novels] = await Promise.all([
      getJson(`${API}/comics?search=${encodeURIComponent(query)}`),
      getJson(`${API}/novels?search=${encodeURIComponent(query)}`),
    ]);
    return parseNuviSearch([...(comics.data ?? []), ...(novels.data ?? [])]);
  },
  async chapters(ref) {
    const match = ref.match(/\/(comics|novels)\/([^/]+)\/?$/);
    if (!match) throw new Error("no series slug in the link");
    const [, kind, slug] = match;
    const data = await getJson(`${API}/${kind}/${slug}`);
    return parseNuviChapters(data.data?.chapters ?? [], kind, slug);
  },
  async pages(ref) {
    const match = ref.match(/\/(comics|novels)\/([^/]+)\/chapter\/([^/]+)$/);
    if (!match) throw new Error("no chapter in the link");
    const [, kind, slug, number] = match;
    const detail = await getJson(`${API}/${kind}/${slug}`);
    const chapter = (detail.data?.chapters ?? []).find(
      (item: NuviChapter) => String(item?.number) === decodeURIComponent(number),
    );
    if (!chapter?.id) throw new Error("could not find this chapter on nuviatoon.org");
    const content = await getJson(
      `${API}/${kind === "comics" ? "comic" : "novel"}-chapters/${chapter.id}/content`,
    );
    const urls = (content.data?.pages ?? [])
      .map((page: { url?: string }) => page?.url)
      .filter((url: unknown): url is string => typeof url === "string");
    if (!urls.length) throw new Error("this chapter has no readable pages on nuviatoon.org");
    return urls;
  },
  owns: (ref) => hostOf(ref) === "nuviatoon.org",
};
