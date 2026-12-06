import { cached } from "./api-cache.js";

const SEARCH_TTL = 10 * 60_000;
const CHAPTER_TTL = 15 * 60_000;

async function getJson(path, params) {
  const query = params ? `?${new URLSearchParams(params)}` : "";
  const response = await fetch(`${path}${query}`);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || response.statusText);
  return data;
}

const queryKey = (query) => query.trim().replace(/\s+/g, " ").toLowerCase();

export const searchTitles = (query, sites) => {
  if (Array.isArray(sites) && sites.length === 0) {
    return Promise.reject(new Error("No sources selected"));
  }
  const params = { q: query };
  if (Array.isArray(sites)) params.sites = sites.join(",");
  const siteKey = Array.isArray(sites) ? sites.join(",") : "all";
  return cached(
    `search:v4:${queryKey(query)}:${siteKey}`,
    SEARCH_TTL,
    () => getJson("/api/search", params),
    (groups) => Array.isArray(groups) && groups.every((group) => !group.error),
  );
};

export const loadChapters = (series) =>
  cached(`chapters:${series.site}:${series.url}`, CHAPTER_TTL, () =>
    getJson("/api/chapters", { site: series.site, url: series.url }),
  );

export const loadPages = (chapter) =>
  getJson("/api/pages", { site: chapter.site, url: chapter.url });
