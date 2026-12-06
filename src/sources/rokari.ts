import * as cheerio from "cheerio";
import { getHtml, postForm } from "../utils/http.ts";
import type { Chapter, Series, Source } from "../structures/source.ts";
import { clean, dedupe, hostOf } from "../utils/html.ts";
import { parseThemesiaPages } from "./themesia.ts";

const BASE = "https://rokaricomics.com";

type RokariPost = {
  post_title?: string | null;
  post_link?: string | null;
  post_image?: string | null;
  post_type?: string | null;
  post_status?: string | null;
  post_latest?: string | null;
};

export function parseRokariSearch(data: { series?: { all?: RokariPost[] }[] }): Series[] {
  return dedupe(
    (data.series?.[0]?.all ?? []).flatMap((post) => {
      if (!post?.post_title || !post?.post_link) return [];
      return [
        {
          site: "rokari",
          siteName: "Rokari Comics",
          title: post.post_title,
          url: post.post_link,
          cover: post.post_image || undefined,
          latest: post.post_latest ? `Chapter ${post.post_latest}` : undefined,
          meta: post.post_status || undefined,
          type: post.post_type?.toLowerCase() || undefined,
        },
      ];
    }),
  );
}

export function parseRokariChapters(html: string): Chapter[] {
  const $ = cheerio.load(html);
  const items: Chapter[] = [];
  $("#chapterlist li").each((_, node) => {
    const link = $(node).find(".eph-num a").first();
    const href = link.attr("href");
    const title = clean(link.find(".chapternum").text());
    if (!href || !title) return;
    const price =
      $(node)
        .find(".chbox > span")
        .toArray()
        .map((span) => clean($(span).text()))
        .find((text) => /^\d+$/.test(text)) ?? "";
    const locked = !!price;
    const date = clean(link.find(".chapterdate").text());
    items.push({
      site: "rokari",
      title,
      url: href,
      meta: locked ? `Locked · ${price} coins` : date || undefined,
      locked: locked || undefined,
    });
  });
  return dedupe(items);
}

export const rokari: Source = {
  id: "rokari",
  name: "Rokari Comics",
  async search(query) {
    const referer = `${BASE}/?s=${encodeURIComponent(query)}`;
    const data = await postForm(
      `${BASE}/wp-admin/admin-ajax.php`,
      { action: "ts_ac_do_search", ts_ac_query: query },
      referer,
    );
    return parseRokariSearch(data);
  },
  async chapters(ref) {
    const chapters = parseRokariChapters(await getHtml(ref));
    if (!chapters.length) throw new Error("could not read this series on rokaricomics.com");
    return chapters;
  },
  async pages(ref) {
    const html = await getHtml(ref);
    const pages = parseThemesiaPages(html);
    if (!pages.length) {
      if (/id="buy-button"|class="lock-card"/i.test(html)) {
        throw new Error("chapter is locked behind a paywall");
      }
      throw new Error("this chapter has no readable pages on rokaricomics.com");
    }
    return pages;
  },
  owns: (ref) => hostOf(ref) === "rokaricomics.com",
};
