import { createHash } from "node:crypto";
import * as cheerio from "cheerio";
import type { Series } from "../structures/source.ts";
import { LayeredStore } from "./store.ts";
import { clean } from "./html.ts";
import { getHtml } from "./http.ts";

export type SearchGroup = {
  id: string;
  name: string;
  results: Series[];
  error?: string;
};

type SeriesInfo = {
  authors: string[];
  description?: string;
};

const INFO_TTL = 60 * 60_000;
const INFO_LIMIT = 400;
const MAX_LOOKUPS = 32;
const LOOKUP_TIMEOUT = 8_000;

const infoCache = new LayeredStore<SeriesInfo>({
  name: "series-info",
  ttlMs: INFO_TTL,
  staleMs: 30 * 24 * 3600_000,
  memoryEntries: Math.max(INFO_LIMIT, 1_000),
});

const STOP_WORDS = new Set(
  (
    "a an the and or of to in on for with is are was were be been being this that these those " +
    "it its as at by from his her their she he they him them not no only but if then than so " +
    "such into over after before who whom which what when where why how about also has have had " +
    "will would can could should may might must do does did one two more most other some any"
  ).split(" "),
);

export function titleKey(title: string): string {
  const key = String(title)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\'’`]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  return key || String(title).trim().toLowerCase();
}

export function seriesTitleKeys(series: Series): string[] {
  return [...new Set([series.title, ...(series.altTitles ?? [])].map(titleKey).filter(Boolean))];
}

export function normalizeType(type: string | undefined): string {
  return String(type ?? "")
    .trim()
    .toLowerCase();
}

export function typesCompatible(left: string | undefined, right: string | undefined): boolean {
  const a = normalizeType(left);
  const b = normalizeType(right);
  return !a || !b || a === b;
}

export function authorKeys(authors: string[] | undefined): string[] {
  const keys = new Set<string>();
  for (const value of authors ?? []) {
    for (const part of String(value).split(/\s*(?:,|;|\/|&|\band\b)\s*/i)) {
      const key = titleKey(part);
      if (key.length > 1 && !/^(unknown|none|updating)$/.test(key)) keys.add(key);
    }
  }
  return [...keys];
}

function descriptionTokens(description: string | undefined): Set<string> {
  const tokens =
    String(description ?? "")
      .normalize("NFKC")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? [];
  const set = new Set<string>();
  for (const token of tokens) {
    if (token.length > 2 && !STOP_WORDS.has(token)) set.add(token);
  }
  return set;
}

export function descriptionMatches(left: string | undefined, right: string | undefined): boolean {
  const a = descriptionTokens(left);
  const b = descriptionTokens(right);
  if (a.size < 10 || b.size < 10) return false;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection++;
  }
  const union = a.size + b.size - intersection;
  const jaccard = union ? intersection / union : 0;
  const containment = intersection / Math.min(a.size, b.size);
  return jaccard >= 0.35 || containment >= 0.6;
}

function collectDescriptions(value: unknown, out: string[]): void {
  if (value == null) return;
  if (Array.isArray(value)) {
    for (const item of value) collectDescriptions(item, out);
    return;
  }
  if (typeof value !== "object") return;
  const record = value as Record<string, unknown>;
  if (typeof record.description === "string") out.push(record.description);
  if (record["@graph"]) collectDescriptions(record["@graph"], out);
}

export function extractSeriesInfo(html: string): SeriesInfo {
  const $ = cheerio.load(html);
  const descriptions: string[] = [];
  const addDescription = (value: string | undefined) => {
    const text = clean(value ?? "");
    if (text.length > 40) descriptions.push(text.slice(0, 1200));
  };

  addDescription($('meta[name="description"]').attr("content"));
  addDescription($('meta[property="og:description"]').attr("content"));
  addDescription($('meta[name="twitter:description"]').attr("content"));
  $("script[type='application/ld+json']").each((_, script) => {
    try {
      const data: unknown = JSON.parse($(script).text());
      collectDescriptions(data, descriptions);
    } catch {}
  });
  const description = descriptions.sort((a, b) => b.length - a.length)[0];

  const authors: string[] = [];
  const seen = new Set<string>();
  const addAuthorValue = (value: string) => {
    const text = clean(value);
    if (!text || text.length > 200) return;
    if (/^(unknown|none|updating|ongoing|completed|n\/a|-+)$/i.test(text)) return;
    for (const part of text.split(/\s*(?:,|;|\/|&|\band\b)\s*/i)) {
      const name = clean(part);
      const key = name.toLowerCase();
      if (name.length < 2 || seen.has(key)) continue;
      seen.add(key);
      authors.push(name);
    }
  };

  const authorLabel = /^(author|artist|writer|story|creator)s?\b/i;
  $("tr").each((_, row) => {
    const cells = $(row).children("td, th");
    if (cells.length < 2) return;
    const label = clean($(cells[0]).text());
    if (!authorLabel.test(label)) return;
    addAuthorValue($(cells[1]).text());
  });
  $(".imptdt").each((_, block) => {
    const item = $(block);
    const label = clean(
      item.find("h1").first().text() || item.find(".imptdt-title").first().text(),
    );
    if (!authorLabel.test(label)) return;
    addAuthorValue(item.find("i").first().text() || item.find(".imptdt-value").first().text());
  });

  return { authors, description };
}

function getSeriesInfo(series: Series): Promise<SeriesInfo> {
  if (series.authors?.length || series.description) {
    return Promise.resolve({ authors: series.authors ?? [], description: series.description });
  }
  return infoCache.load(JSON.stringify([series.site, series.url]), async () => {
    const url = new URL(series.url);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new Error("unsupported series url");
    }
    return extractSeriesInfo(await getHtml(url.href));
  });
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

function sameWork(left: Series, right: Series): boolean {
  const leftAuthors = authorKeys(left.authors);
  const rightAuthors = authorKeys(right.authors);
  if (
    leftAuthors.length &&
    rightAuthors.length &&
    leftAuthors.some((name) => rightAuthors.includes(name))
  ) {
    return true;
  }
  return descriptionMatches(left.description, right.description);
}

export async function enrichSeriesMatches(groups: SearchGroup[]): Promise<void> {
  const all = groups.flatMap((group) => group.results ?? []);
  if (all.length < 2) {
    for (const series of all) delete series.description;
    return;
  }

  const byKey = new Map<string, Series[]>();
  for (const series of all) {
    const key = titleKey(series.title);
    const list = byKey.get(key);
    if (list) list.push(series);
    else byKey.set(key, [series]);
  }

  const candidates = new Set<Series>();
  for (const list of byKey.values()) {
    if (new Set(list.map((series) => series.site)).size < 2) continue;
    for (const series of list) candidates.add(series);
  }
  if (!candidates.size) {
    for (const series of all) delete series.description;
    return;
  }

  const pending = [...candidates]
    .filter((series) => !series.authors?.length && !series.description)
    .sort((a, b) => `${a.site}:${a.url}`.localeCompare(`${b.site}:${b.url}`))
    .slice(0, MAX_LOOKUPS);
  await infoCache.prefetch(pending.map((series) => JSON.stringify([series.site, series.url])));
  await Promise.all(
    pending.map(async (series) => {
      const info = await withTimeout(getSeriesInfo(series), LOOKUP_TIMEOUT);
      if (!info) return;
      if (info.authors.length) series.authors = info.authors;
      if (info.description) series.description = info.description;
    }),
  );

  const entries = [...candidates];
  const keySets = new Map<Series, Set<string>>();
  for (const series of entries) keySets.set(series, new Set(seriesTitleKeys(series)));

  const parent = new Map<Series, Series>();
  const componentSites = new Map<Series, Set<string>>();
  for (const series of entries) {
    parent.set(series, series);
    componentSites.set(series, new Set([series.site]));
  }
  const find = (series: Series): Series => {
    let current = series;
    let next = parent.get(current);
    while (next && next !== current) {
      current = next;
      next = parent.get(current);
    }
    return current;
  };
  const union = (left: Series, right: Series) => {
    const a = find(left);
    const b = find(right);
    if (a === b) return;

    const leftSites = componentSites.get(a)!;
    const rightSites = componentSites.get(b)!;
    for (const site of rightSites) if (leftSites.has(site)) return;

    parent.set(b, a);
    for (const site of rightSites) leftSites.add(site);
  };

  for (let i = 0; i < entries.length; i++) {
    const left = entries[i];
    const leftKeys = keySets.get(left)!;
    for (let j = i + 1; j < entries.length; j++) {
      const right = entries[j];
      if (!typesCompatible(left.type, right.type)) continue;
      const rightKeys = keySets.get(right)!;
      let overlaps = false;
      for (const key of leftKeys) {
        if (rightKeys.has(key)) {
          overlaps = true;
          break;
        }
      }
      if (overlaps && sameWork(left, right)) union(left, right);
    }
  }

  const components = new Map<Series, Series[]>();
  for (const series of entries) {
    const root = find(series);
    const list = components.get(root);
    if (list) list.push(series);
    else components.set(root, [series]);
  }

  for (const component of components.values()) {
    const base = [...new Set(component.flatMap(seriesTitleKeys))].sort()[0] ?? "series";
    const representative =
      component.map((series) => `${series.site}:${series.url}`).sort()[0] ?? base;
    const digest = createHash("sha1")
      .update(`${base}|${representative}`)
      .digest("hex")
      .slice(0, 16);
    const mergeKey = `m:${digest}`;
    for (const series of component) series.mergeKey = mergeKey;
  }

  for (const series of all) delete series.description;
}
