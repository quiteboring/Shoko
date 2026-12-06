async function getJson(path, params) {
  const query = params ? `?${new URLSearchParams(params)}` : "";
  const response = await fetch(`${path}${query}`);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || response.statusText);
  return data;
}

export const searchTitles = (query) => getJson("/api/search", { q: query });

export const loadChapters = (series) => getJson("/api/chapters", { site: series.site, url: series.url });

export const loadPages = (chapter) => getJson("/api/pages", { site: chapter.site, url: chapter.url });
