type Entry<T> = {
  value: T;
  expiresAt: number;
  staleUntil: number;
};

export type LoadOptions = {
  ttlMs?: number;
  staleMs?: number;
};

export type CacheStats = {
  size: number;
  hits: number;
  misses: number;
  pending: number;
};

const RETRY_MS = 30_000;

export class TtlCache<T> {
  private readonly entries = new Map<string, Entry<T>>();
  private readonly pending = new Map<string, Promise<T>>();
  private readonly retryAt = new Map<string, number>();
  private readonly ttlMs: number;
  private readonly staleMs: number;
  private readonly maxEntries: number;
  private hits = 0;
  private misses = 0;

  constructor(ttlMs: number, maxEntries: number, staleMs = 0) {
    this.ttlMs = ttlMs;
    this.staleMs = staleMs;
    this.maxEntries = maxEntries;
  }

  load(key: string, loader: () => Promise<T>, options: LoadOptions = {}): Promise<T> {
    const now = Date.now();
    const entry = this.read(key);
    if (entry) {
      if (entry.expiresAt > now) {
        this.hits++;
        return Promise.resolve(entry.value);
      }
      const staleMs = options.staleMs ?? this.staleMs;
      if (staleMs > 0 && entry.staleUntil > now) {
        this.hits++;
        this.revalidate(key, loader, options);
        return Promise.resolve(entry.value);
      }
    }
    this.misses++;
    return this.fetch(key, loader, options);
  }

  entry(key: string): Entry<T> | null {
    return this.read(key);
  }

  set(key: string, value: T, options: LoadOptions = {}): void {
    const now = Date.now();
    const ttlMs = options.ttlMs ?? this.ttlMs;
    const staleMs = options.staleMs ?? this.staleMs;
    const expiresAt = now + Math.max(0, ttlMs);
    this.entries.delete(key);
    this.entries.set(key, { value, expiresAt, staleUntil: expiresAt + Math.max(0, staleMs) });
    this.evict();
  }

  delete(key: string): void {
    this.entries.delete(key);
    this.retryAt.delete(key);
  }

  clear(): void {
    this.entries.clear();
    this.pending.clear();
    this.retryAt.clear();
  }

  stats(): CacheStats {
    return {
      size: this.entries.size,
      hits: this.hits,
      misses: this.misses,
      pending: this.pending.size,
    };
  }

  private revalidate(key: string, loader: () => Promise<T>, options: LoadOptions): void {
    if (this.pending.has(key)) return;
    if ((this.retryAt.get(key) ?? 0) > Date.now()) return;
    void this.fetch(key, loader, options).catch(() => {
      this.retryAt.set(key, Date.now() + RETRY_MS);
    });
  }

  private fetch(key: string, loader: () => Promise<T>, options: LoadOptions): Promise<T> {
    const pending = this.pending.get(key);
    if (pending) return pending;

    const request = Promise.resolve()
      .then(loader)
      .then((value) => {
        this.set(key, value, options);
        this.retryAt.delete(key);
        return value;
      })
      .finally(() => {
        this.pending.delete(key);
      });
    this.pending.set(key, request);
    return request;
  }

  private read(key: string): Entry<T> | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry;
  }

  private evict(): void {
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
    }
  }
}
