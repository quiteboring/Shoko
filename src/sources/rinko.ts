import * as cheerio from "cheerio";
import { getHtml, postForm } from "../utils/http.ts";
import type { Chapter, Series, Source } from "../structures/source.ts";
import { clean, dedupe, hostOf, isHttp } from "../utils/html.ts";

const BASE = "https://rinkocomics.com";

export function parseRinkoSearch(html: string): Series[] {
  const $ = cheerio.load(html);
  const items: Series[] = [];
  $("section ul li a[href]").each((_, anchor) => {
    const url = $(anchor).attr("href") ?? "";
    if (!/\/comic\/[^/]+\/?$/.test(url)) return;
    const title = clean($(anchor).find("span.line-clamp-2").text());
    if (!title) return;
    const latest = clean(
      $(anchor)
        .find("span")
        .filter((_, span) => /^Ch\.\s*[\d.]+$/.test(clean($(span).text())))
        .first()
        .text(),
    );
    items.push({
      site: "rinko",
      siteName: "Rinko Comics",
      title,
      url,
      cover: $(anchor).find("img").attr("src"),
      latest: latest || undefined,
    });
  });
  return dedupe(items);
}

export function parseRinkoChapters(html: string): Chapter[] {
  const $ = cheerio.load(html);
  const items: Chapter[] = [];
  $("a.chapter-item, a[href*='/chapter/']").each((_, anchor) => {
    const link = $(anchor);
    const locked = link.hasClass("is-locked") || link.attr("data-price") != null;
    const href = link.attr("href") ?? "";
    const url = href && href !== "#" ? href : (link.attr("data-permalink") ?? "");
    if (!/\/chapter\//.test(url)) return;
    const text = clean(link.text()) || clean(link.attr("data-title") ?? "");
    const title = text.match(/Chapter\s+[\d.]+/i)?.[0];
    if (!title) return;
    const price = link.attr("data-price");
    const meta = locked
      ? `Locked${price ? ` · ${price} coins` : ""}`
      : text
          .slice(text.indexOf(title) + title.length)
          .replace(/^[·\s]+/, "")
          .trim() || undefined;
    items.push({ site: "rinko", title, url, meta, locked: locked || undefined });
  });
  return dedupe(items);
}

export function parseRinkoPages(html: string): string[] {
  const $ = cheerio.load(html);
  const encoded = $("#cwPages").text().trim();
  if (!encoded) return [];
  try {
    const raw = Buffer.from(encoded, "base64");
    if (raw.length <= 16) return [];
    const out = Buffer.alloc(raw.length - 16);
    for (let i = 0; i < out.length; i++) out[i] = raw[i + 16] ^ raw[i % 16];
    const parsed: unknown = JSON.parse(out.toString("utf8"));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (url): url is string =>
        typeof url === "string" && isHttp(url) && !url.includes("/wp-admin/admin-ajax.php"),
    );
  } catch {
    return [];
  }
}

export async function rinkoChapters(ref: string): Promise<Chapter[]> {
  const html = await getHtml(ref);
  const items = parseRinkoChapters(html);
  const $ = cheerio.load(html);
  const more = $("#cwMoreChapters");
  const nonce = html.match(/comicworld_ajax = \{[^}]*"nonce":"([^"]+)"/)?.[1];
  const comicId = more.attr("data-comic-id");
  if (!more.length || !nonce || !comicId) return items;

  let offset = Number(more.attr("data-offset") ?? "0");
  const order = more.attr("data-order") ?? "desc";
  for (let page = 0; page < 50; page++) {
    const data = await postForm(
      `${BASE}/wp-admin/admin-ajax.php`,
      {
        action: "load_more_chapters",
        nonce,
        comic_id: comicId,
        offset: String(offset),
        order,
        ui: "v2",
      },
      ref,
    ).catch(() => null);
    const fragment = data?.success ? String(data.data?.html ?? "") : "";
    const count = Number(data?.data?.count ?? 0);
    if (!fragment || !count) break;
    items.push(...parseRinkoChapters(fragment));
    offset += count;
  }
  return dedupe(items);
}

export const rinko: Source = {
  id: "rinko",
  name: "Rinko Comics",
  async search(query) {
    return parseRinkoSearch(await getHtml(`${BASE}/comic/?q=${encodeURIComponent(query)}`));
  },
  chapters: rinkoChapters,
  async pages(ref) {
    return parseRinkoPages(await getHtml(ref));
  },
  owns: (ref) => hostOf(ref) === "rinkocomics.com",
};
