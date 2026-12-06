import { titleKey } from "./group.js";

const PREFIX = "shoko:series:";

export function readSeries(title) {
  try {
    const raw = sessionStorage.getItem(PREFIX + titleKey(title));
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeSeries(title, series) {
  try {
    const slim = series.map(({ site, siteName, url, cover, type }) => ({ site, siteName, url, cover, type }));
    sessionStorage.setItem(PREFIX + titleKey(title), JSON.stringify(slim));
  } catch {
  }
}
