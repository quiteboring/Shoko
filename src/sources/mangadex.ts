import { dedupe, hostOf } from "../utils/html.ts";
import type { Chapter, Series, Source } from "../structures/source.ts";

const BASE = "https://mangadex.org";
const API = "https://api.mangadex.org";

async function apiGet(url: string): Promise<any> {
  const res = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} from api.mangadex.org`);
  return res.json();
}

type MangadexTitle = Record<string, string>;

type MangadexManga = {
  id?: string;
  attributes?: {
    title?: MangadexTitle | null;
    altTitles?: MangadexTitle[] | null;
    status?: string | null;
    originalLanguage?: string | null;
    description?: MangadexTitle | null;
  } | null;
  relationships?:
    | {
        type?: string | null;
        attributes?: { fileName?: string | null; name?: string | null } | null;
      }[]
    | null;
};

function pickTitle(
  candidates: MangadexTitle[] | null | undefined,
  fallback?: MangadexTitle | null,
): string | undefined {
  const values = [...(fallback ? [fallback] : []), ...(candidates ?? [])];
  for (const entry of values) {
    if (entry?.en) return entry.en;
  }
  for (const entry of values) {
    const first = Object.values(entry ?? {})[0];
    if (first) return first;
  }
  return undefined;
}

export function parseMangadexSearch(manga: MangadexManga[] = []): Series[] {
  return dedupe(
    manga.flatMap((entry) => {
      const attrs = entry?.attributes;
      const title = pickTitle(attrs?.altTitles, attrs?.title);
      if (!entry?.id || !title) return [];
      const coverFile = entry.relationships?.find((rel) => rel?.type === "cover_art")?.attributes
        ?.fileName;
      const alts = (attrs?.altTitles ?? [])
        .flatMap((alt) => Object.values(alt ?? {}))
        .filter((alt): alt is string => !!alt && alt !== title);
      const authors = [
        ...new Set(
          (entry.relationships ?? [])
            .filter((rel) => rel?.type === "author" || rel?.type === "artist")
            .map((rel) => rel.attributes?.name)
            .filter((name): name is string => !!name),
        ),
      ];
      const description = attrs?.description?.en ?? Object.values(attrs?.description ?? {})[0];
      const type =
        attrs?.originalLanguage === "ja"
          ? "manga"
          : attrs?.originalLanguage === "ko"
            ? "manhwa"
            : attrs?.originalLanguage === "zh"
              ? "manhua"
              : undefined;
      return [
        {
          site: "mangadex",
          siteName: "MangaDex",
          title,
          url: `${BASE}/title/${entry.id}`,
          cover: coverFile
            ? `https://uploads.mangadex.org/covers/${entry.id}/${coverFile}`
            : undefined,
          meta: attrs?.status ? attrs.status.replace(/-/g, " ") : undefined,
          type,
          altTitles: alts.length ? alts.slice(0, 12) : undefined,
          authors: authors.length ? authors : undefined,
          description: description || undefined,
        },
      ];
    }),
  );
}

type MangadexChapter = {
  id?: string;
  attributes?: {
    chapter?: string | null;
    title?: string | null;
    externalUrl?: string | null;
    pages?: number | null;
  } | null;
};

export function parseMangadexChapters(items: MangadexChapter[] = []): Chapter[] {
  return dedupe(
    items.flatMap((entry) => {
      const attrs = entry?.attributes;
      if (!entry?.id) return [];
      const number = attrs?.chapter?.trim();
      const label = number ? `Chapter ${number}` : attrs?.title?.trim() || "Oneshot";
      if (attrs?.externalUrl) {
        return [
          {
            site: "mangadex",
            title: label,
            url: attrs.externalUrl,
            meta: "Hosted off-site",
            external: true,
          },
        ];
      }
      return [
        {
          site: "mangadex",
          title: label,
          meta: attrs?.title || undefined,
          url: `${BASE}/chapter/${entry.id}`,
        },
      ];
    }),
  );
}

export const mangadex: Source = {
  id: "mangadex",
  name: "MangaDex",
  async search(query) {
    const params = new URLSearchParams({
      title: query,
      limit: "16",
    });
    params.append("includes[]", "cover_art");
    params.append("includes[]", "author");
    params.append("includes[]", "artist");
    params.append("contentRating[]", "safe");
    params.append("contentRating[]", "suggestive");
    const data = await apiGet(`${API}/manga?${params}`);
    return parseMangadexSearch(data.data ?? []);
  },
  async chapters(ref) {
    const id = ref.match(/mangadex\.org\/title\/([a-z0-9-]+)/i)?.[1];
    if (!id) throw new Error("no series id in the link");
    const chapters: MangadexChapter[] = [];
    for (let offset = 0; offset < 2000; offset += 500) {
      const params = new URLSearchParams({
        limit: "500",
        offset: String(offset),
        "order[chapter]": "desc",
      });
      params.append("translatedLanguage[]", "en");
      const data = await apiGet(`${API}/manga/${id}/feed?${params}`);
      const batch: MangadexChapter[] = data.data ?? [];
      chapters.push(...batch);
      if (batch.length < 500) break;
    }
    return parseMangadexChapters(chapters);
  },
  async pages(ref) {
    const id = ref.match(/mangadex\.org\/chapter\/([a-z0-9-]+)/i)?.[1];
    if (!id) throw new Error("no chapter id in the link");
    const data = await apiGet(`${API}/at-home/server/${id}`);
    const baseUrl: string | undefined = data?.baseUrl;
    const hash: string | undefined = data?.chapter?.hash;
    const images: string[] = data?.chapter?.data ?? [];
    const pages = images
      .filter((name) => typeof name === "string")
      .map((name) => `${baseUrl}/data/${hash}/${name}`);
    if (!pages.length) throw new Error("this chapter has no readable pages on mangadex.org");
    return pages;
  },
  owns: (ref) => hostOf(ref) === "mangadex.org",
};
