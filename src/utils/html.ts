export const clean = (text: string) => text.replace(/\s+/g, " ").trim();

export const isHttp = (url: string) => /^https?:\/\//i.test(url);

export function unique<T>(items: T[]): T[] {
  return [...new Set(items)];
}

export function dedupe<T extends { url: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.url)) return false;
    seen.add(item.url);
    return true;
  });
}

export function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

export function matchesQuery(title: string, query: string): boolean {
  const squash = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  if (squash(title).includes(squash(query))) return true;
  const words = query
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 1);
  if (!words.length) return true;
  const haystack = title.toLowerCase();
  return words.every((word) => haystack.includes(word));
}

export function splitChapterText(text: string): { title: string; meta?: string } {
  const parts = clean(text).match(/^(Chapter\s+[\d.]+)\s*(.*)$/i);
  return parts ? { title: parts[1], meta: parts[2] || undefined } : { title: clean(text) };
}
