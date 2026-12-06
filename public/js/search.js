import { el, byId } from "./dom.js";
import { mergeGroups } from "./group.js";
import { searchTitles } from "./api.js";
import { go } from "./router.js";
import { writeSeries } from "./series-cache.js";
import { mediaUrl } from "./media.js";
import { state } from "./state.js";

const form = byId("search-form");
const input = byId("q");
const statusEl = byId("status");
const resultsEl = byId("results");
const heroEl = byId("hero");

export function setStatus(text) {
  statusEl.textContent = text;
}

export function initSearch() {
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const query = input.value.trim();
    if (query.length < 2) return void setStatus("Type at least 2 characters");

    go(`/search?${new URLSearchParams({ q: query })}`);
  });
}

export function showHome() {
  state.searchRun++;
  heroEl.hidden = false;
  resultsEl.replaceChildren();
  setStatus("");
  document.title = "Shoko — Manga Index";
}

export async function runSearch(params) {
  const query = (params.get("q") ?? "").trim();
  if (query.length < 2) {
    showHome();
    setStatus("Type at least 2 characters");
    return;
  }

  input.value = query;
  heroEl.hidden = true;
  const run = ++state.searchRun;
  setStatus("Searching sources");
  resultsEl.replaceChildren();
  document.title = `${query} — Shoko`;

  try {
    const groups = await searchTitles(query);
    if (run !== state.searchRun) return;
    renderGroups(groups);
  } catch (error) {
    if (run === state.searchRun) setStatus(`Search failed — ${error.message}`);
  }
}

function renderGroups(groups) {
  const items = mergeGroups(groups);
  const failed = groups.filter((group) => group.error);
  setStatus(
    `${items.length} title${items.length === 1 ? "" : "s"} / ${groups.length} source${groups.length === 1 ? "" : "s"}` +
      (failed.length ? ` / ${failed.length} failed` : ""),
  );

  resultsEl.replaceChildren();
  for (const group of failed) {
    resultsEl.append(el("p", "notice error", `${group.name} unavailable — ${group.error}`));
  }
  if (!items.length) {
    if (!failed.length) resultsEl.append(el("p", "notice", "No matches"));
    return;
  }

  const grid = el("div", "grid");
  for (const item of items) grid.append(card(item));
  resultsEl.append(grid);
}

function card(item) {
  const button = el("button", "card");
  button.type = "button";
  button.setAttribute("aria-label", `${item.title} — open title page`);

  const cover = el("div", "cover");
  if (item.cover && /^(https?:\/\/|\/)/i.test(item.cover)) {
    const image = el("img");
    image.src = mediaUrl(item.cover);
    image.alt = "";
    image.loading = "lazy";
    image.referrerPolicy = "no-referrer";
    image.addEventListener("error", () => image.replaceWith(fallback(item.title)));
    cover.append(image);
  } else {
    cover.append(fallback(item.title));
  }

  const body = el("div", "card-body");
  body.append(el("span", "card-title", item.title));
  const meta = [item.type, item.type ? "" : item.meta].filter(Boolean).join(" · ");
  if (meta) body.append(el("span", "card-meta", meta));

  button.append(cover, body);
  button.addEventListener("click", () => openTitle(item));
  return button;
}

function fallback(title) {
  return el("span", "fallback", (title[0] || "?").toUpperCase());
}

function openTitle(item) {
  writeSeries(item.title, item.series);
  const params = new URLSearchParams({ title: item.title });
  const first = item.series[0];
  if (first) {
    params.set("site", first.site);
    params.set("url", first.url);
  }
  if (item.type) params.set("type", item.type);
  go(`/title?${params}`);
}
