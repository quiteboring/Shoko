import * as cheerio from "cheerio";
import { getHtml } from "../utils/http.ts";
import type { Chapter, Series, Source } from "../structures/source.ts";
import { clean, dedupe, hostOf, isHttp, unique } from "../utils/html.ts";

export type ThemesiaOptions = {
  id: string;
  name: string;
  base: string;
  seriesPath: string;
  host: string;
};

export function parseThemesiaSearch(html: string, seriesPath: string): Series[] {
  const $ = cheerio.load(html);
  const items: Series[] = [];
  $(".listupd .bsx").each((_, box) => {
    const anchor = $(box).find(`a[href*="${seriesPath}"]`).first();
    const url = anchor.attr("href");
    const title = clean($(box).find(".tt").text()) || clean(anchor.attr("title") ?? "");
    if (!url || !title) return;
    const latest = clean($(box).find(".epxs").text());
    const status = clean($(box).find(".status i").text());
    const typeEl = $(box).find(".violet-format, .type").first();
    const type =
      clean(typeEl.text()).toLowerCase() ||
      clean(clean(typeEl.attr("class") ?? "").replace(/\btype\b/gi, "")).toLowerCase();
    items.push({
      site: "",
      siteName: "",
      title,
      url,
      cover: $(box).find("img").attr("src"),
      latest: latest || undefined,
      meta: status || undefined,
      type: type || undefined,
    });
  });
  return dedupe(items);
}

export function parseThemesiaChapters(html: string): Chapter[] {
  const $ = cheerio.load(html);
  const items: Chapter[] = [];
  $("#chapterlist li a, .chbox a").each((_, anchor) => {
    const link = $(anchor);
    const locked =
      link.attr("data-coin") != null ||
      link.hasClass("is-locked") ||
      link.attr("data-bs-target") === "#lockedChapterModal";
    const href = link.attr("href") ?? "";
    const url =
      href ||
      link.attr("data-permalink") ||
      `locked:${clean(link.attr("data-title") ?? link.text())}`;
    const text = clean(link.attr("data-title") ?? link.text()).match(
      /^(Chapter\s+[\d.]+)\s*(.*)$/i,
    );
    if (!text) return;
    items.push({
      site: "",
      title: text[1],
      meta: locked ? "Locked behind a paywall" : text[2] || undefined,
      url,
      locked: locked || undefined,
    });
  });
  return dedupe(items);
}

export function parseThemesiaPages(html: string): string[] {
  const $ = cheerio.load(html);
  const urls: string[] = [];

  $("#readerarea img").each((_, img) => {
    const src = $(img).attr("src") || $(img).attr("data-src") || "";
    if (isHttp(src)) urls.push(src);
  });

  $("script:not([src])").each((_, script) => {
    const text = $(script).html() ?? "";
    const marker = "ts_reader.run(";
    const start = text.indexOf(marker);
    const end = text.lastIndexOf(")");
    if (start === -1 || end <= start) return;
    try {
      const data = JSON.parse(text.slice(start + marker.length, end));
      const images = data?.sources?.[0]?.images;
      if (Array.isArray(images)) urls.push(...images.filter(isHttp));
    } catch {}
  });

  return unique(urls);
}

export function createThemesiaSource(options: ThemesiaOptions): Source {
  const { id, name, base, seriesPath, host } = options;
  return {
    id,
    name,
    async search(query) {
      const html = await getHtml(`${base}/?s=${encodeURIComponent(query)}`);
      return parseThemesiaSearch(html, seriesPath).map((item) => ({
        ...item,
        site: id,
        siteName: name,
      }));
    },
    async chapters(ref) {
      return parseThemesiaChapters(await getHtml(ref)).map((item) => ({ ...item, site: id }));
    },
    async pages(ref) {
      const html = await getHtml(ref);
      const pages = parseThemesiaPages(html);
      if (!pages.length && /id="buy-button"|class="lock-card"|"protected":true/i.test(html)) {
        throw new Error("chapter is locked behind a paywall");
      }
      return pages;
    },
    owns: (ref) => hostOf(ref) === host,
  };
}
