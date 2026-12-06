import * as cheerio from "cheerio";
import { getHtmlRaw } from "../utils/http.ts";
import type { Chapter, Series, Source } from "../structures/source.ts";
import { clean, dedupe, hostOf, unique } from "../utils/html.ts";

const BASE = "https://asurascans.com";
const NAV_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  Referer: `${BASE}/`,
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "same-origin",
  "Upgrade-Insecure-Requests": "1",
};

export function parseAsuraSearch(html: string): Series[] {
  const $ = cheerio.load(html);
  const items: Series[] = [];
  $(".series-card").each((_, card) => {
    const anchor = $(card).find('a[href*="/comics/"]').first();
    const href = anchor.attr("href") ?? "";
    const title =
      clean($(card).find("h3").first().text()) || clean($(card).find("img").attr("alt") ?? "");
    if (!href || !title) return;
    const cover = $(card).find("img").attr("src");
    items.push({
      site: "",
      siteName: "",
      title,
      url: new URL(href, BASE).href,
      cover: cover ? new URL(cover, BASE).href : undefined,
    });
  });
  return dedupe(items);
}

export function parseAsuraChapters(html: string): Chapter[] {
  const $ = cheerio.load(html);
  const items: Chapter[] = [];
  $('a[href*="/chapter/"]').each((_, anchor) => {
    const href = $(anchor).attr("href") ?? "";
    if (!href.includes("/comics/")) return;
    const text = clean($(anchor).find("span").first().text()) || clean($(anchor).text());
    const match = text.match(/Chapter\s+([\d.]+)/i);
    if (!match) return;
    items.push({
      site: "",
      title: `Chapter ${match[1]}`,
      url: new URL(href, BASE).href,
    });
  });
  return dedupe(items);
}

export function parseAsuraPages(html: string): string[] {
  const text = html
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
  const urls = [
    ...text.matchAll(
      /https:\/\/cdn\.asurascans\.com\/asura-images\/chapters\/[^"\s]+?\.(?:webp|jpg|jpeg|png)(?:\?[^"\s]*)?/g,
    ),
  ].map((match) => match[0]);
  return unique(urls);
}

export const asura: Source = {
  id: "asura",
  name: "Asura Scans",
  async search(query) {
    const html = await getHtmlRaw(
      `${BASE}/browse?search=${encodeURIComponent(query)}`,
      NAV_HEADERS,
    );
    return parseAsuraSearch(html).map((item) => ({
      ...item,
      site: "asura",
      siteName: "Asura Scans",
    }));
  },
  async chapters(ref) {
    const html = await getHtmlRaw(ref, NAV_HEADERS);
    return parseAsuraChapters(html).map((item) => ({ ...item, site: "asura" }));
  },
  async pages(ref) {
    const html = await getHtmlRaw(ref, NAV_HEADERS);
    const pages = parseAsuraPages(html);
    if (!pages.length && /is_premium&quot;:\[0,true|"is_premium":\[0,true/.test(html)) {
      throw new Error("chapter is locked behind a paywall");
    }
    return pages;
  },
  owns: (ref) => {
    const host = hostOf(ref);
    return host === "asurascans.com" || host === "www.asurascans.com";
  },
};
