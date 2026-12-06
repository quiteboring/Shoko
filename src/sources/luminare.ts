import * as cheerio from "cheerio";
import { getHtml, getHtmlRaw } from "../utils/http.ts";
import { clean, dedupe, hostOf } from "../utils/html.ts";
import type { Chapter, Series, Source } from "../structures/source.ts";

const BASE = "https://luminaretranslations.com";

const NAV_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "same-origin",
  "Upgrade-Insecure-Requests": "1",
};

export function parseLuminareSearch(html: string): Series[] {
  const $ = cheerio.load(html);
  const bySlug = new Map<string, string>();
  $("a.post-row[href*='/series/']").each((_, anchor) => {
    const href = $(anchor).attr("href") ?? "";
    const slug = href.match(/\/series\/([^/?#]+)/)?.[1];
    const row = clean($(anchor).find(".pr-body b").first().text());
    const title = row.split(/\s+[–—-]\s+/)[0].trim();
    if (slug && title) bySlug.set(slug, title);
  });
  return dedupe(
    [...bySlug.entries()].map(([slug, title]) => ({
      site: "luminare",
      siteName: "Luminare Translations",
      title,
      url: `${BASE}/series/${slug}/`,
    })),
  );
}

export function parseLuminareChapters(html: string): Chapter[] {
  const $ = cheerio.load(html);
  const novel = $("body").hasClass("is-novel") || $(".badge-ln").length > 0;
  const items: Chapter[] = [];
  $("a.ch-row").each((_, anchor) => {
    const link = $(anchor);
    const href = link.attr("href");
    if (!href) return;
    const label =
      clean(link.find(".ttl").first().text()) || clean(link.find(".k-ch").first().text());
    if (!label) return;
    items.push({
      site: "luminare",
      title: label,
      url: new URL(href, BASE).href,
      ...(novel ? { external: true } : {}),
    });
  });
  return dedupe(items);
}

export function parseLuminarePages(html: string): string[] {
  const $ = cheerio.load(html);
  const pages: string[] = [];
  $("#r-content img").each((_, node) => {
    const image = $(node);
    const src = image.attr("data-src") || image.attr("src") || "";
    if (!/^https?:\/\//i.test(src)) return;
    if (pages[pages.length - 1] === src) return;
    pages.push(src);
  });
  return pages;
}

export const luminare: Source = {
  id: "luminare",
  name: "Luminare Translations",
  async search(query) {
    return parseLuminareSearch(await getHtml(`${BASE}/?s=${encodeURIComponent(query)}`));
  },
  async chapters(ref) {
    const chapters = parseLuminareChapters(await getHtml(ref));
    if (!chapters.length) throw new Error("could not read this series on luminaretranslations.com");
    return chapters;
  },
  async pages(ref) {
    const pages = parseLuminarePages(await getHtmlRaw(ref, NAV_HEADERS));
    if (!pages.length)
      throw new Error("this chapter has no readable pages on luminaretranslations.com");
    return pages;
  },
  owns: (ref) => hostOf(ref) === "luminaretranslations.com",
};
