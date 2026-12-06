export function titleKey(title) {
  const key = String(title)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\'’`]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  return key || String(title).trim().toLowerCase();
}

export function seriesKeys(series) {
  return [...(series.altTitles ?? []), series.title].map(titleKey);
}

export function hasTitleKey(series, key) {
  return seriesKeys(series).includes(key);
}

export function normalizeType(type) {
  return String(type ?? "")
    .trim()
    .toLowerCase();
}

function authorKeys(series) {
  const keys = new Set();
  for (const value of series.authors ?? []) {
    for (const part of String(value).split(/\s*(?:,|;|\/|&|\band\b)\s*/i)) {
      const key = titleKey(part);
      if (key.length > 1 && !/^(unknown|none|updating)$/.test(key)) keys.add(key);
    }
  }
  return keys;
}

function authorsCompatible(left, right) {
  const a = authorKeys(left);
  const b = authorKeys(right);
  if (!a.size && !b.size) return true;
  if (!a.size || !b.size) return false;
  return [...a].some((key) => b.has(key));
}

export function mergeGroups(groups) {
  const buckets = [];
  const seenSeries = new Set();
  for (const group of groups) {
    for (const series of group.results ?? []) {
      const identity = `${series.site}\u0000${series.url}`;
      if (seenSeries.has(identity)) continue;
      seenSeries.add(identity);

      const keys = seriesKeys(series);
      const type = normalizeType(series.type);

      let bucket = buckets.find((entry) => {
        if (entry.series.some((existing) => existing.site === series.site)) return false;
        const sameType = !type || !entry.type || entry.type === type;
        if (!sameType) return false;
        if (series.mergeKey || entry.mergeKey) {
          return !!series.mergeKey && series.mergeKey === entry.mergeKey;
        }
        if (!keys.some((key) => entry.keys.has(key))) return false;
        return entry.series.every((existing) => authorsCompatible(existing, series));
      });
      if (!bucket) {
        bucket = {
          keys: new Set(),
          mergeKey: series.mergeKey || undefined,
          title: series.title,
          type: type || undefined,
          cover: undefined,
          coverSite: undefined,
          latest: undefined,
          series: [],
          sites: [],
        };
        buckets.push(bucket);
      }
      keys.forEach((key) => bucket.keys.add(key));
      if (!bucket.type && type) bucket.type = type;

      bucket.series.push(series);
      if (!bucket.sites.includes(series.siteName)) bucket.sites.push(series.siteName);
      if (
        series.cover &&
        (!bucket.cover || (bucket.coverSite === "mangadex" && series.site !== "mangadex"))
      ) {
        bucket.cover = series.cover;
        bucket.coverSite = series.site;
      }
      bucket.latest ??= series.latest;
    }
  }
  return buckets;
}

export function chapterNumber(title) {
  const match = String(title).match(/(\d+(?:\.\d+)?)/);
  return match ? match[1] : null;
}

export function filterGroups(groups, query) {
  const text = query.trim().toLowerCase();
  if (!text) return groups;
  return groups.filter((group) => group.label.toLowerCase().includes(text));
}

export function chapterGroups(chapters) {
  const groups = new Map();
  for (const chapter of chapters) {
    const number = chapterNumber(chapter.title);
    const key = number ?? chapter.title;
    let group = groups.get(key);
    if (!group) {
      group = {
        label: number ? `Chapter ${number}` : chapter.title,
        value: number ? Number(number) : Number.NEGATIVE_INFINITY,
        sources: [],
      };
      groups.set(key, group);
    }
    if (!group.sources.some((entry) => entry.site === chapter.site)) group.sources.push(chapter);
  }
  return [...groups.values()].sort((a, b) => {
    if (a.value === b.value) return a.label.localeCompare(b.label);
    return b.value - a.value;
  });
}
