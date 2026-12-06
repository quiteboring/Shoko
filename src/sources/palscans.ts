import * as cheerio from "cheerio";
import { getHtml } from "../utils/http.ts";
import type { Chapter, Series, Source } from "../structures/source.ts";
import { clean, dedupe, hostOf, isHttp } from "../utils/html.ts";

const BASE = "https://palscans.org";

export function parsePalSearch(html: string): Series[] {
  const $ = cheerio.load(html);
  const items: Series[] = [];
  $("article").each((_, card) => {
    const seriesAnchors = $(card)
      .find("a[href]")
      .filter((_, anchor) => /^\/series\/[^/]+$/.test($(anchor).attr("href") ?? ""));
    const titleAnchor = seriesAnchors
      .filter((_, anchor) => !$(anchor).find("img").length && clean($(anchor).text()).length > 0)
      .first();
    const href = titleAnchor.attr("href") ?? seriesAnchors.first().attr("href") ?? "";
    if (!href) return;
    const title =
      clean(titleAnchor.text()) ||
      clean(($(card).find("img[alt]").attr("alt") ?? "").replace(/\s+cover$/i, ""));
    if (!title) return;
    const latest = clean($(card).find("a[href*='/chapter-']").first().text());
    const meta = clean(
      $(card)
        .find("span")
        .filter((_, span) => /^(manga|manhwa|manhua)$/i.test(clean($(span).text())))
        .first()
        .text(),
    );
    items.push({
      site: "palscans",
      siteName: "PALScans",
      title,
      url: new URL(href, BASE).href,
      cover: $(card).find("img").attr("src"),
      latest: latest || undefined,
      meta: meta || undefined,
      type: meta.toLowerCase() || undefined,
    });
  });
  return dedupe(items);
}

export function parsePalChapters(html: string): Chapter[] {
  const $ = cheerio.load(html);
  const items: Chapter[] = [];
  const locked = new Set<string>();
  for (const match of html.matchAll(/"href":"([^"]*\/chapter-[\d.]+)","locked":(true|false)/g)) {
    if (match[2] === "true") locked.add(match[1]);
  }
  $("a[href*='/chapter-']").each((_, anchor) => {
    const href = $(anchor).attr("href") ?? "";
    if (!/^\/series\/[^/]+\/chapter-[\d.]+$/.test(href)) return;
    const number = clean($(anchor).find("span").first().text());
    if (!/^Ch\.\s*[\d.]+$/.test(number)) return;
    const name = clean($(anchor).find("span.font-medium").first().text());
    const date = $(anchor).find("time[title]").first().attr("title") ?? "";
    const plain = `Chapter ${number.replace(/^Ch\.\s*/, "")}`;
    const meta = [name && name !== plain ? name : "", date].filter(Boolean).join(" · ");
    items.push({
      site: "palscans",
      title: number,
      url: new URL(href, BASE).href,
      meta: meta || undefined,
      locked: locked.has(href) || undefined,
    });
  });
  return dedupe(items);
}

export function parsePalPages(html: string): string[] {
  const re =
    /https:\/\/img\.palscans\.org\/pages\/([^"'\\\s]+?)\/(\d{4})-([a-z0-9]+)\.(480|720|1080|1440)\.webp/gi;
  const best = new Map<string, { url: string; size: number; page: number }>();

  for (const match of html.matchAll(re)) {
    const [, path, page, hash, size] = match;
    const key = `${path}/${page}-${hash}`;
    const width = Number(size);
    const current = best.get(key);
    if (!current || width > current.size) {
      best.set(key, { url: match[0], size: width, page: Number(page) });
    }
  }

  return [...best.values()].sort((a, b) => a.page - b.page).map((entry) => entry.url);
}

export const palscans: Source = {
  id: "palscans",
  name: "PALScans",
  async search(query) {
    return parsePalSearch(await getHtml(`${BASE}/search?q=${encodeURIComponent(query)}`));
  },
  async chapters(ref) {
    return parsePalChapters(await getHtml(ref));
  },
  async pages(ref) {
    return parsePalPages(await getHtml(ref));
  },
  owns: (ref) => hostOf(ref) === "palscans.org" && isHttp(ref),
};
