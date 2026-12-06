import * as cheerio from "cheerio";
import { getHtml } from "../utils/http.ts";
import type { Chapter, Series, Source } from "../structures/source.ts";
import { dedupe, hostOf, unique } from "../utils/html.ts";

const BASE = "https://vortexscans.org";
const API = "https://api.vortexscans.org";

type VortexPost = {
  id?: number;
  slug?: string;
  postTitle?: string;
  featuredImage?: string;
  seriesType?: string;
  seriesStatus?: string;
  releaseYear?: number;
  chapters?: { number?: number; isLocked?: boolean }[];
};

type VortexChapter = {
  slug?: string;
  number?: number;
  title?: string;
  isLocked?: boolean;
  isAccessible?: boolean;
};

export function parseVortexSearch(data: { posts?: VortexPost[] }): Series[] {
  return dedupe(
    (data.posts ?? []).flatMap((post) => {
      if (!post.slug || !post.postTitle) return [];
      const latest = post.chapters?.[0]?.number;
      return [
        {
          site: "vortexscans",
          siteName: "Vortex Scans",
          title: post.postTitle,
          url: `${BASE}/series/${post.slug}?id=${post.id ?? ""}`,
          cover: post.featuredImage,
          latest: latest != null ? `Chapter ${latest}` : undefined,
          meta:
            [post.seriesStatus?.toLowerCase(), post.releaseYear].filter(Boolean).join(" · ") ||
            undefined,
          type: post.seriesType?.toLowerCase() || undefined,
        },
      ];
    }),
  );
}

export function parseVortexChapters(
  data: { post?: { chapters?: VortexChapter[] } },
  slug: string,
): Chapter[] {
  return dedupe(
    (data.post?.chapters ?? []).flatMap((chapter) => {
      if (chapter.slug == null || chapter.number == null) return [];
      return [
        {
          site: "vortexscans",
          title: `Chapter ${chapter.number}`,
          url: `${BASE}/series/${slug}/${chapter.slug}`,
          meta: chapter.title || undefined,
          locked: chapter.isLocked === true || chapter.isAccessible === false || undefined,
        },
      ];
    }),
  );
}

export function parseVortexPages(html: string): string[] {
  const $ = cheerio.load(html);
  const images = $("img[data-reader-page-image='true']").toArray();
  images.sort(
    (a, b) =>
      Number($(a).attr("data-reader-index") ?? 0) - Number($(b).attr("data-reader-index") ?? 0),
  );
  return unique(
    images.map((image) => $(image).attr("src") ?? "").filter((src) => /^https?:\/\//i.test(src)),
  );
}

export const vortexscans: Source = {
  id: "vortexscans",
  name: "Vortex Scans",
  async search(query) {
    const url =
      `${BASE}/api/query?page=1&perPage=24&view=archive` +
      `&searchTerm=${encodeURIComponent(query)}&orderBy=totalViews&orderDirection=desc`;
    return parseVortexSearch(JSON.parse(await getHtml(url)));
  },
  async chapters(ref) {
    const url = new URL(ref);
    const id = url.searchParams.get("id");
    const slug = url.pathname.match(/^\/series\/([^/]+)$/)?.[1] ?? "";
    if (!id) throw new Error("vortexscans series id missing");
    const data = JSON.parse(
      await getHtml(`${API}/api/chapters?postId=${id}&skip=0&take=all&order=desc`),
    );
    return parseVortexChapters(data, slug);
  },
  async pages(ref) {
    const html = await getHtml(ref);
    const pages = parseVortexPages(html);
    if (!pages.length && /Cost to Unlock|isLockedByCoins/i.test(html)) {
      throw new Error("chapter is locked behind a paywall");
    }
    return pages;
  },
  owns: (ref) => hostOf(ref) === "vortexscans.org",
};
