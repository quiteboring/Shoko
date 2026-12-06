const PREFIX = "shoko:api:";
const MAX_ENTRIES = 40;
const MAX_CHARS = 1_500_000;

const memory = new Map();
const pending = new Map();

function remember(key, entry) {
  memory.delete(key);
  memory.set(key, entry);
  while (memory.size > MAX_ENTRIES) {
    const oldest = memory.keys().next();
    if (oldest.done) break;
    memory.delete(oldest.value);
  }
}

function readStored(key) {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;

    let entry;
    try {
      entry = JSON.parse(raw);
    } catch {
      sessionStorage.removeItem(key);
      return null;
    }

    if (!entry || typeof entry.expiresAt !== "number" || !("value" in entry)) {
      sessionStorage.removeItem(key);
      return null;
    }
    if (entry.expiresAt <= Date.now()) {
      sessionStorage.removeItem(key);
      return null;
    }
    return entry;
  } catch {
    return null;
  }
}

function prune() {
  try {
    const names = [];
    for (let index = 0; index < sessionStorage.length; index++) {
      const name = sessionStorage.key(index);
      if (name?.startsWith(PREFIX)) names.push(name);
    }

    const live = [];
    for (const name of names) {
      const raw = sessionStorage.getItem(name);
      if (raw == null) continue;

      let storedAt = 0;
      let expiresAt = 0;
      try {
        const entry = JSON.parse(raw);
        storedAt = Number(entry?.storedAt) || 0;
        expiresAt = Number(entry?.expiresAt) || 0;
      } catch {
      }

      if (expiresAt <= Date.now()) {
        sessionStorage.removeItem(name);
        continue;
      }
      live.push({ name, size: name.length + raw.length, storedAt });
    }

    let chars = live.reduce((total, entry) => total + entry.size, 0);
    live.sort((a, b) => a.storedAt - b.storedAt);
    while (live.length > MAX_ENTRIES || chars > MAX_CHARS) {
      const oldest = live.shift();
      if (!oldest) break;
      sessionStorage.removeItem(oldest.name);
      chars -= oldest.size;
    }
  } catch {
  }
}

function writeStored(key, entry) {
  let raw;
  try {
    raw = JSON.stringify(entry);
  } catch {
    return;
  }
  if (raw.length > MAX_CHARS) return;

  try {
    sessionStorage.setItem(key, raw);
    prune();
  } catch {
    prune();
    try {
      sessionStorage.setItem(key, raw);
    } catch {
    }
  }
}

export function cached(key, ttlMs, loader, shouldStore = () => true) {
  const now = Date.now();
  const hit = memory.get(key);
  if (hit) {
    if (hit.expiresAt > now) {
      remember(key, hit);
      return Promise.resolve(hit.value);
    }
    memory.delete(key);
  }

  const stored = readStored(key);
  if (stored) {
    const entry = {
      value: stored.value,
      storedAt: Number(stored.storedAt) || now,
      expiresAt: stored.expiresAt,
    };
    remember(key, entry);
    return Promise.resolve(entry.value);
  }

  const running = pending.get(key);
  if (running) return running;

  const request = Promise.resolve()
    .then(loader)
    .then((value) => {
      if (shouldStore(value)) {
        const entry = { value, storedAt: Date.now(), expiresAt: Date.now() + ttlMs };
        remember(key, entry);
        writeStored(key, entry);
      }
      return value;
    })
    .finally(() => {
      pending.delete(key);
    });
  pending.set(key, request);
  return request;
}
