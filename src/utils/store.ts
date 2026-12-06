import { TtlCache } from "./cache.ts";
import { cacheGet, cacheGetMany, queueWrite } from "./redis.ts";

export type StoreOptions<T> = {
  name: string;
  ttlMs: number;
  staleMs: number;
  memoryEntries: number;
  persist?: (value: T) => boolean;
};

export class LayeredStore<T> {
  private readonly memory: TtlCache<T>;
  private readonly options: StoreOptions<T>;

  constructor(options: StoreOptions<T>) {
    this.options = options;
    this.memory = new TtlCache<T>(options.ttlMs, options.memoryEntries, options.staleMs);
  }

  async load(key: string, loader: () => Promise<T>): Promise<T> {
    const loadOptions = { ttlMs: this.options.ttlMs, staleMs: this.options.staleMs };

    if (!this.memory.entry(key)) {
      const record = await cacheGet<T>(this.options.name, key);
      if (record) this.warm(key, record.value, record.freshUntil);
    }

    return this.memory.load(key, () => this.fetch(key, loader), loadOptions);
  }

  async prefetch(keys: string[]): Promise<void> {
    const missing = keys.filter((key) => !this.memory.entry(key));
    if (!missing.length) return;

    const records = await cacheGetMany<T>(this.options.name, missing);
    for (const [key, record] of records) this.warm(key, record.value, record.freshUntil);
  }

  stats() {
    return this.memory.stats();
  }

  private warm(key: string, value: T, freshUntil: number): void {
    this.memory.set(key, value, {
      ttlMs: Math.max(0, freshUntil - Date.now()),
      staleMs: this.options.staleMs,
    });
  }

  private async fetch(key: string, loader: () => Promise<T>): Promise<T> {
    const value = await loader();
    if (!this.options.persist || this.options.persist(value)) {
      queueWrite({
        kind: this.options.name,
        key,
        value,
        ttlMs: this.options.ttlMs,
        staleMs: this.options.staleMs,
      });
    }
    return value;
  }
}
