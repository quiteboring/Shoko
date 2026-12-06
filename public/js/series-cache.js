import { titleKey } from "./group.js";

const PREFIX = "shoko:series:v2:";

function cacheKey(title, mergeKey) {
  const base = PREFIX + titleKey(title);
  return mergeKey ? `${base}:${mergeKey}` : base;
}

export function readSeries(title, mergeKey) {
  try {
    const raw = sessionStorage.getItem(cacheKey(title, mergeKey));
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeSeries(title, series, mergeKey) {
  try {
    const slim = series.map(({ site, siteName, url, cover, type, mergeKey }) => ({
      site,
      siteName,
      url,
      cover,
      type,
      mergeKey,
    }));
    sessionStorage.setItem(cacheKey(title, mergeKey), JSON.stringify(slim));
  } catch {}
}
