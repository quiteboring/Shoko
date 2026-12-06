import { byId, el } from "./dom.js";

const STORAGE_KEY = "shoko:sources:v1";
const DEFAULT_ID = "comizy";

const button = byId("source-button");
const countEl = byId("source-count");
const dialog = byId("source-dialog");
const listEl = byId("source-list");
const closeButton = byId("source-close");
const allButton = byId("source-all");
const noneButton = byId("source-none");
const selectedEl = byId("source-selected");

let catalog = [];
let selected = new Set([DEFAULT_ID]);
let openedWith = null;
let started = false;
let resolveReady;

export const sourcesReady = new Promise((resolve) => {
  resolveReady = resolve;
});

const listeners = new Set();

export function onSourcesChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function selectedList() {
  if (!catalog.length) return [...selected];
  return catalog.filter((source) => selected.has(source.id)).map((source) => source.id);
}

export function selectedSources() {
  return selectedList();
}

export function setSelectedSources(ids) {
  if (!catalog.length) return selectedList();
  const allowed = new Set(catalog.map((source) => source.id));
  selected = new Set((Array.isArray(ids) ? ids : []).filter((id) => allowed.has(id)));
  persist();
  syncChecks();
  syncCount();
  return selectedList();
}

function readStored() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw == null) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.filter((id) => typeof id === "string" && id.length > 0);
  } catch {
    return null;
  }
}

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...selected]));
  } catch {}
}

function defaults() {
  const known = new Set(catalog.map((source) => source.id));
  if (known.has(DEFAULT_ID)) return [DEFAULT_ID];
  return catalog.length ? [catalog[0].id] : [DEFAULT_ID];
}

function applyStored() {
  const known = new Set(catalog.map((source) => source.id));
  const stored = readStored();
  if (!stored) {
    selected = new Set(defaults());
    return;
  }
  if (!stored.length) {
    selected = new Set();
    return;
  }
  const usable = stored.filter((id) => known.has(id));
  selected = new Set(usable.length ? usable : defaults());
}

function syncCount() {
  const count = selectedList().length;
  if (countEl) countEl.textContent = String(count);
  if (button) button.setAttribute("aria-label", `Choose sources — ${count} selected`);
  if (selectedEl) selectedEl.textContent = `${count} of ${catalog.length} selected`;
}

function syncChecks() {
  for (const input of listEl?.querySelectorAll('input[type="checkbox"]') ?? []) {
    input.checked = selected.has(input.value);
  }
}

function renderList() {
  if (!listEl) return;
  listEl.replaceChildren();
  const ordered = [...catalog];
  const at = ordered.findIndex((source) => source.id === DEFAULT_ID);
  if (at > 0) ordered.unshift(ordered.splice(at, 1)[0]);

  for (const source of ordered) {
    const label = el("label", "source-option");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.value = source.id;
    input.checked = selected.has(source.id);
    input.addEventListener("change", () => {
      if (input.checked) selected.add(source.id);
      else selected.delete(source.id);
      persist();
      syncCount();
    });
    label.append(
      input,
      el("span", "source-option-name", source.name),
      el("span", "source-option-id", source.id),
    );
    listEl.append(label);
  }
  syncCount();
}

async function loadCatalog() {
  try {
    const response = await fetch("/api/sources", { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error("sources unavailable");
    const data = await response.json();
    const list = Array.isArray(data)
      ? data.filter(
          (source) => source && typeof source.id === "string" && typeof source.name === "string",
        )
      : [];
    if (!list.length) throw new Error("no sources");
    catalog = list;
  } catch {
    catalog = [{ id: DEFAULT_ID, name: "Comizy" }];
  }
  applyStored();
  renderList();
  resolveReady();
}

export function initSourceFilter() {
  if (started) return sourcesReady;
  started = true;
  void loadCatalog();
  return sourcesReady;
}

button?.addEventListener("click", () => {
  void (async () => {
    await sourcesReady;
    if (!dialog) return;
    openedWith = new Set(selectedList());
    syncChecks();
    syncCount();
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    if (!dialog.open) dialog.showModal();
  })();
});

closeButton?.addEventListener("click", () => {
  applySelection();
  dialog?.close();
});

allButton?.addEventListener("click", () => {
  selected = new Set(catalog.map((source) => source.id));
  persist();
  syncChecks();
  syncCount();
});

noneButton?.addEventListener("click", () => {
  selected.clear();
  persist();
  syncChecks();
  syncCount();
});

function applySelection() {
  if (!openedWith) return;
  const after = new Set(selectedList());
  const changed = after.size !== openedWith.size || [...after].some((id) => !openedWith.has(id));
  openedWith = null;
  if (!changed) return;
  for (const listener of listeners) listener(selectedList());
}

dialog?.addEventListener("keydown", (event) => {
  if (event.key === "Escape") applySelection();
});

dialog?.addEventListener("click", (event) => {
  if (event.target !== dialog) return;
  applySelection();
  dialog.close();
});
