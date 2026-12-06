import { byId, el, redirectIcon, safeUrl } from "./dom.js";
import { chapterGroups, hasTitleKey, normalizeType, titleKey } from "./group.js";
import { loadChapters, searchTitles } from "./api.js";
import { createChapterList } from "./chapter-list.js";
import { leave, replace } from "./router.js";
import { readSeries, writeSeries } from "./series-cache.js";
import { state } from "./state.js";
import { mediaUrl } from "./media.js";
import { openReader } from "./reader.js";
import { selectedSources, sourcesReady } from "./sources.js";

const pageEl = byId("series");
const sourceButton = byId("source-button");
const resultsEl = byId("results");
const heroEl = byId("hero");
const coverEl = byId("series-cover");
const titleEl = byId("series-title");
const metaEl = byId("series-meta");
const sitesEl = byId("series-sites");
const backLink = byId("series-back");

const chapterList = createChapterList({
  list: byId("chapter-list"),
  onPick: (chapter) => openReader(chapter),
});

export function initSeries() {
  backLink.addEventListener("click", (event) => {
    event.preventDefault();
    closeSeries();
  });
}

export function openSeriesFromParams(params) {
  const title = params.get("title") ?? "";
  if (!title) {
    replace("/");
    return false;
  }
  const site = params.get("site") ?? "";
  const url = params.get("url") ?? "";
  const mergeKey = params.get("merge") ?? "";
  const series = site && url ? [{ site, url, mergeKey: mergeKey || undefined }] : [];
  void openSeries({
    title,
    type: params.get("type") ?? "",
    mergeKey: mergeKey || undefined,
    series,
  });
  return true;
}

export async function openSeries(item) {
  const run = ++state.chapterRun;
  state.seriesTitle = item.title;
  state.type = normalizeType(item.type);

  pageEl.hidden = false;
  resultsEl.hidden = true;
  heroEl.hidden = true;
  if (sourceButton) sourceButton.hidden = true;
  backLink.href = history.state?.from ?? "/";
  document.title = `${item.title} — Shoko`;
  titleEl.textContent = item.title;
  metaEl.textContent = "Loading chapters";
  sitesEl.replaceChildren();
  chapterList.reset(null);

  const series = await resolveSeries(item);
  if (run !== state.chapterRun) return;

  state.series = series;
  if (!state.type) state.type = normalizeType(series.find((entry) => entry.type)?.type);
  renderHeader(item, series);

  const settled = await Promise.allSettled(series.map((entry) => loadChapters(entry)));
  if (run !== state.chapterRun) return;

  const chapters = [];
  const names = [];
  const failed = [];
  for (const result of settled) {
    if (result.status === "rejected") {
      failed.push(result.reason instanceof Error ? result.reason.message : String(result.reason));
      continue;
    }
    names.push(result.value.name);
    for (const chapter of result.value.chapters) {
      chapters.push({ ...chapter, siteName: result.value.name });
    }
  }

  const groups = chapterGroups(chapters);
  state.readingGroups = groups;
  state.chapterFailures = failed;

  const sourceCount = new Set(names).size;
  const sourceWord = sourceCount === 1 ? "source" : "sources";
  metaEl.textContent =
    [state.type, `${sourceCount} ${sourceWord}`].filter(Boolean).join(" / ") +
    (failed.length ? ` / ${failed.length} failed` : "");
  chapterList.reset(groups, failed);
}

async function resolveSeries(item) {
  const provided = item.series ?? [];
  const cached = readSeries(item.title, item.mergeKey);
  if (cached.length) return uniqueSources([...provided, ...cached]);
  if (provided.length > 1) return uniqueSources(provided);
  if (!item.mergeKey && provided.length) return uniqueSources(provided);

  await sourcesReady;
  const sites = selectedSources();
  if (!sites.length) return uniqueSources(provided);

  const key = titleKey(item.title);
  const found = [];
  try {
    for (const group of await searchTitles(item.title, sites)) {
      for (const result of group.results ?? []) {
        if (item.mergeKey) {
          if (result.mergeKey === item.mergeKey) found.push(result);
        } else if (!result.mergeKey && hasTitleKey(result, key)) {
          found.push(result);
        }
      }
    }
  } catch {}
  const series = uniqueSources([...provided, ...found]);
  if (series.length) writeSeries(item.title, series, item.mergeKey);
  return series;
}

function uniqueSources(entries) {
  const unique = [];
  const bySite = new Map();
  for (const entry of entries) {
    if (!entry || typeof entry.site !== "string" || typeof entry.url !== "string") continue;
    const seen = bySite.get(entry.site);
    if (!seen) {
      const copy = { ...entry };
      bySite.set(entry.site, copy);
      unique.push(copy);
      continue;
    }
    for (const key of ["cover", "type", "siteName", "mergeKey"]) {
      if (!seen[key] && entry[key]) seen[key] = entry[key];
    }
  }
  return unique;
}

function renderHeader(item, series) {
  coverEl.replaceChildren();
  const cover = (
    series.find((entry) => entry.cover && entry.site !== "mangadex") ??
    series.find((entry) => entry.cover)
  )?.cover;
  if (cover && /^(https?:\/\/|\/)/i.test(cover)) {
    const image = el("img");
    image.src = mediaUrl(cover);
    image.alt = "";
    image.referrerPolicy = "no-referrer";
    image.addEventListener("error", () => coverEl.replaceChildren(fallback(item.title)));
    coverEl.append(image);
  } else {
    coverEl.append(fallback(item.title));
  }

  sitesEl.replaceChildren();
  for (const entry of series) {
    const link = el("a", "site-link", siteName(entry));
    link.href = safeUrl(entry.url);
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.append(redirectIcon());
    sitesEl.append(link);
  }
}

function siteName(entry) {
  return entry.siteName ?? entry.name ?? entry.site;
}

export function closeSeries(navigate = true) {
  if (pageEl.hidden) return;
  pageEl.hidden = true;
  resultsEl.hidden = false;
  if (sourceButton) sourceButton.hidden = false;
  state.chapterRun++;
  if (navigate) leave("/title");
}

function fallback(title) {
  return el("span", "fallback", (title[0] || "?").toUpperCase());
}
