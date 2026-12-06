import { byId, el, redirectIcon, safeUrl } from "./dom.js";
import { loadPages } from "./api.js";
import { handleRoute, leave, replace } from "./router.js";
import { state } from "./state.js";
import { createChapterList } from "./chapter-list.js";
import { mediaUrl } from "./media.js";

const reader = byId("reader");
const readerSeries = byId("reader-series");
const readerTitle = byId("reader-title");
const readerCount = byId("reader-count");
const readerTitleLink = byId("reader-title-link");
const readerPages = byId("reader-pages");
const readerSelect = byId("reader-chapters");
const readerSources = byId("reader-sources");
const readerPrev = byId("reader-prev");
const readerNext = byId("reader-next");
const readerFullscreen = byId("reader-fullscreen");
const readerProgressBar = byId("reader-progress-bar");
const readerFoot = byId("reader-foot");
const readerFootPrev = byId("reader-foot-prev");
const readerFootNext = byId("reader-foot-next");
const picker = byId("chapter-picker");
const pickerTitle = byId("picker-title");

const PREFS_KEY = "shoko:reader-prefs";
const LEGACY_MODE_KEY = "shoko:reader-mode";
const DEFAULTS = { mode: "scroll", width: "normal", gap: "on" };
const TALL_RATIO = 1.6;

const settingsPanel = byId("reader-settings-panel");
const settingsButton = byId("reader-settings");
let prefs = readPrefs();
let readingMode = prefs.mode === "page" ? "page" : "scroll";
let pageNodes = [];
let pageCount = 0;
let pageIndex = 0;
let progressFrame = 0;
let wheelTurn = 0;

const pickerList = createChapterList({
  list: byId("picker-list"),
  filter: byId("picker-filter"),
  onPick: (chapter) => {
    picker.close();
    openReader(chapter);
  },
  sourceOf: () => state.reading?.site ?? null,
});

export function initReader() {
  byId("reader-close").addEventListener("click", () => closeReader());
  byId("picker-close").addEventListener("click", () => picker.close());
  readerSelect.addEventListener("click", openPicker);
  readerTitleLink.addEventListener("click", (event) => {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    closeReader();
  });
  picker.addEventListener("click", (event) => {
    if (event.target === picker) picker.close();
  });
  readerPrev.addEventListener("click", () => goSibling(1));
  readerNext.addEventListener("click", () => goSibling(-1));
  readerFootPrev.addEventListener("click", () => goSibling(1));
  readerFootNext.addEventListener("click", () => goSibling(-1));

  readerSources.addEventListener("change", () => {
    const group = state.reading ? state.readingGroups[state.reading.index] : null;
    const entry = group?.sources.find((candidate) => candidate.url === readerSources.value);
    if (entry) openReader(entry);
    else renderSourcePicker();
  });

  settingsButton.addEventListener("click", (event) => {
    event.stopPropagation();
    settingsPanel.hidden = !settingsPanel.hidden;
    settingsButton.setAttribute("aria-expanded", String(!settingsPanel.hidden));
  });

  settingsPanel.addEventListener("click", (event) => {
    const button = event.target.closest("[data-pref]");
    if (button) setPref(button.dataset.pref, button.dataset.value);
  });

  document.addEventListener("click", (event) => {
    if (settingsPanel.hidden) return;
    if (event.target.closest("#reader-settings, #reader-settings-panel")) return;
    closeSettings();
  });

  readerFullscreen.addEventListener("click", () => toggleFullscreen());

  readerPages.addEventListener("click", (event) => {
    if (readingMode !== "page" || !pageCount) return;
    if (event.target.closest("button, a")) return;
    if (event.clientX < window.innerWidth * 0.4) previousPage();
    else nextPage();
  });

  readerPages.addEventListener("wheel", onWheel, { passive: false });
  reader.addEventListener("scroll", scheduleProgress, { passive: true });
  document.addEventListener("keydown", onKeydown);
  applyPrefs();
}

function onKeydown(event) {
  if (reader.hidden || picker.open) return;
  if (event.target instanceof HTMLElement && event.target.closest("input, select, textarea"))
    return;
  if (event.key === "Escape") {
    if (!settingsPanel.hidden) return closeSettings();
    return closeReader();
  }
  if (event.key === "f" || event.key === "F") return void toggleFullscreen();

  if (readingMode === "page") {
    if (["ArrowRight", "ArrowDown", " ", "PageDown"].includes(event.key)) {
      event.preventDefault();
      nextPage();
    } else if (["ArrowLeft", "ArrowUp", "PageUp"].includes(event.key)) {
      event.preventDefault();
      previousPage();
    }
    return;
  }

  if (event.key === "ArrowLeft") goSibling(1);
  else if (event.key === "ArrowRight") goSibling(-1);
  else if (event.key === " " || event.key === "PageDown") {
    event.preventDefault();
    reader.scrollBy({ top: window.innerHeight * 0.9, behavior: smoothScroll() });
  }
}

function openPicker() {
  if (!state.reading) return;
  pickerTitle.textContent = state.seriesTitle || "Chapters";
  pickerList.clearFilter();
  pickerList.reset(state.readingGroups, state.chapterFailures);
  picker.showModal();
  byId("picker-filter").focus();
}

export function openReaderFromParams(params) {
  const site = params.get("site") ?? "";
  const url = params.get("url") ?? "";
  const title = params.get("title") || "Chapter";
  if (!site || !url) {
    closeReader(false);
    return false;
  }
  state.seriesTitle = params.get("series") ?? "";
  state.type = (params.get("type") ?? "").toLowerCase();
  void openReader({ site, url, title }, false);
  return true;
}

export async function openReader(chapter, push = true) {
  if (push) {
    const params = new URLSearchParams({
      site: chapter.site,
      url: chapter.url,
      title: chapter.title,
    });
    if (state.seriesTitle) params.set("series", state.seriesTitle);
    if (state.type) params.set("type", state.type);

    history.pushState({ from: location.pathname + location.search }, "", `/read?${params}`);
  }

  state.reading = locateReading(chapter);
  const run = ++state.readerRun;
  pageNodes = [];
  pageCount = 0;
  pageIndex = 0;
  if (picker.open) picker.close();
  closeSettings();
  document.title = `${chapter.title} — Shoko`;
  readerSeries.textContent = chapter.title;
  readerTitle.textContent = state.seriesTitle || chapter.title;
  readerTitleLink.href = titleUrl() ?? "/";
  readerProgressBar.style.transform = "scaleX(0)";
  readerPages.replaceChildren(el("p", "reader-note", "Loading pages"));
  reader.hidden = false;
  document.documentElement.classList.add("locked");
  reader.scrollTop = 0;
  updateReaderNav();
  applyMode();

  try {
    const data = await loadPages(chapter);
    if (run !== state.readerRun) return;
    renderPages(data.pages);
  } catch (error) {
    if (run !== state.readerRun) return;
    pageCount = 0;
    readerPages.replaceChildren(noteFor(error.message, chapter));
    updateProgress();
  }
}

function noteFor(message, chapter) {
  const note = el("p", "reader-note", message);
  if (!/^https?:/i.test(chapter.url)) return note;
  note.append(" ");
  const link = el("a", "text-link", `Open on ${chapter.siteName ?? chapter.site}`);
  link.append(redirectIcon());
  link.href = safeUrl(chapter.url);
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  note.append(link);
  return note;
}

function renderPages(urls) {
  readerPages.replaceChildren();
  pageNodes = [];
  pageCount = urls.length;
  pageIndex = 0;

  if (!urls.length) {
    readerPages.append(el("p", "reader-note", "No pages found — open the source"));
    updateProgress();
    return;
  }

  urls.forEach((url, index) => {
    const page = el("div", "page");
    const image = el("img");
    image.src = mediaUrl(url);
    image.alt = `Page ${index + 1}`;
    image.loading = index < 2 ? "eager" : "lazy";
    image.decoding = "async";
    image.referrerPolicy = "no-referrer";
    image.addEventListener("error", () => {
      image.replaceWith(el("p", "reader-note", `Page ${index + 1} unavailable`));
      scheduleProgress();
    });
    image.addEventListener("load", () => {
      markTall(page);
      scheduleProgress();
    });
    page.append(image);
    pageNodes.push(page);
    readerPages.append(page);
  });

  applyMode();
}

export function closeReader(navigate = true) {
  state.readerRun++;
  state.reading = null;
  pageNodes = [];
  pageCount = 0;
  pageIndex = 0;
  updateReaderNav();
  updateProgress();
  reader.hidden = true;
  readerPages.replaceChildren();
  readerCount.textContent = "";
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  document.documentElement.classList.remove("locked");
  if (!navigate) return;

  if (history.state?.from?.startsWith("/title")) return void leave("/read");
  const url = titleUrl();
  if (!url) return void leave("/read");
  replace(url);
  handleRoute();
}

function titleUrl() {
  if (!state.seriesTitle) return null;
  const params = new URLSearchParams({ title: state.seriesTitle });
  if (state.type) params.set("type", state.type);
  return `/title?${params}`;
}

function locateReading(chapter) {
  for (let index = 0; index < state.readingGroups.length; index++) {
    if (state.readingGroups[index].sources.some((entry) => entry.url === chapter.url)) {
      return { index, site: chapter.site, url: chapter.url };
    }
  }
  return null;
}

function readableSources(group) {
  return group.sources.filter(
    (entry) => !entry.locked && !entry.external && /^https?:/i.test(entry.url),
  );
}

function readableChapter(group, site) {
  const readable = readableSources(group);
  return readable.find((entry) => entry.site === site) ?? readable[0] ?? null;
}

function siblingChapter(direction) {
  if (!state.reading) return null;
  for (
    let index = state.reading.index + direction;
    index >= 0 && index < state.readingGroups.length;
    index += direction
  ) {
    const chapter = readableChapter(state.readingGroups[index], state.reading.site);
    if (chapter) return chapter;
  }
  return null;
}

function goSibling(direction) {
  const chapter = siblingChapter(direction);
  if (chapter) openReader(chapter);
}

function updateReaderNav() {
  const hasContext = Boolean(state.reading);
  const previous = hasContext ? siblingChapter(1) : null;
  const next = hasContext ? siblingChapter(-1) : null;

  readerPrev.hidden = !hasContext;
  readerNext.hidden = !hasContext;
  readerPrev.disabled = !previous;
  readerNext.disabled = !next;
  readerFoot.hidden = !hasContext;
  readerFootPrev.disabled = !previous;
  readerFootNext.disabled = !next;

  readerSelect.hidden = !hasContext || !state.readingGroups.length;
  readerSelect.textContent = hasContext
    ? (state.readingGroups[state.reading.index]?.label ?? "Chapters")
    : "Chapters";
  renderSourcePicker();
}

function renderSourcePicker() {
  readerSources.replaceChildren();
  const group = state.reading ? state.readingGroups[state.reading.index] : null;
  const available = group ? readableSources(group) : [];
  if (available.length < 2) {
    readerSources.hidden = true;
    return;
  }
  for (const entry of available) {
    const option = el("option", null, entry.siteName);
    option.value = entry.url;
    readerSources.append(option);
  }
  readerSources.value = state.reading.url;
  readerSources.hidden = false;
}

function isVerticalFormat() {
  return state.type.includes("manhwa") || state.type.includes("manhua");
}

function applyMode() {
  const vertical = isVerticalFormat();
  if (vertical) readingMode = "scroll";
  const paged = readingMode === "page";
  reader.classList.toggle("mode-page", paged);
  readerPages.classList.toggle("mode-page", paged);
  syncSettings();

  if (!paged) {
    updateProgress();
    return;
  }
  pageNodes.forEach(markTall);
  showPage(pageIndex);
  reader.scrollTop = 0;
}

function showPage(index) {
  if (!pageCount) {
    pageIndex = 0;
    updateProgress();
    return;
  }
  const changed = pageIndex !== Math.min(Math.max(index, 0), pageCount - 1);
  pageIndex = Math.min(Math.max(index, 0), pageCount - 1);
  pageNodes.forEach((node, position) =>
    node.classList.toggle("is-current", position === pageIndex),
  );
  if (changed) pageNodes[pageIndex]?.scrollTo({ top: 0 });
  markTall(pageNodes[pageIndex]);

  for (const offset of [-1, 1]) {
    const neighbour = pageNodes[pageIndex + offset]?.querySelector("img");
    if (neighbour && neighbour.loading !== "eager") neighbour.loading = "eager";
  }
  updateProgress();
}

function updateProgress() {
  if (!pageCount) {
    readerProgressBar.style.transform = "scaleX(0)";
    readerCount.textContent = "";
    return;
  }

  if (readingMode === "page") {
    readerCount.textContent = `${pageIndex + 1} / ${pageCount}`;
    readerProgressBar.style.transform = `scaleX(${(pageIndex + 1) / pageCount})`;
    return;
  }

  pageIndex = visiblePage();
  const max = reader.scrollHeight - reader.clientHeight;
  const ratio = max > 0 ? Math.min(1, Math.max(0, reader.scrollTop / max)) : 1;
  readerCount.textContent = `${pageIndex + 1} / ${pageCount}`;
  readerProgressBar.style.transform = `scaleX(${ratio})`;
}

function visiblePage() {
  const middle = window.innerHeight / 2;
  for (let index = 0; index < pageNodes.length; index++) {
    if (pageNodes[index].getBoundingClientRect().bottom > middle) return index;
  }
  return Math.max(0, pageNodes.length - 1);
}

function nextPage() {
  if (readingMode === "page") {
    if (scrollTallPage(1)) return;
    if (pageIndex < pageCount - 1) return showPage(pageIndex + 1);
  }
  goSibling(-1);
}

function previousPage() {
  if (readingMode === "page") {
    if (scrollTallPage(-1)) return;
    if (pageIndex > 0) return showPage(pageIndex - 1);
  }
  goSibling(1);
}

function markTall(node) {
  if (!node || node.classList.contains("is-tall")) return;
  const image = node.querySelector("img");
  if (!image || !image.naturalWidth) return;
  if (image.naturalHeight / image.naturalWidth > TALL_RATIO) node.classList.add("is-tall");
}

function onWheel(event) {
  if (readingMode !== "page" || !pageCount || event.deltaY === 0) return;
  const node = pageNodes[pageIndex];
  if (!node || !node.classList.contains("is-tall")) return;
  const max = node.scrollHeight - node.clientHeight;
  if (max <= 0) return;
  const forward = event.deltaY > 0;
  const atEdge = forward ? node.scrollTop >= max - 2 : node.scrollTop <= 2;
  if (!atEdge) return;
  event.preventDefault();
  const now = Date.now();
  if (now - wheelTurn < 400) return;
  wheelTurn = now;
  if (forward) nextPage();
  else previousPage();
}

function scrollTallPage(direction) {
  const node = pageNodes[pageIndex];
  if (!node || !node.classList.contains("is-tall")) return false;
  const max = node.scrollHeight - node.clientHeight;
  if (max <= 0) return false;
  const slack = 2;
  if (direction > 0 ? node.scrollTop >= max - slack : node.scrollTop <= slack) return false;
  const top = Math.min(max, Math.max(0, node.scrollTop + direction * node.clientHeight * 0.85));
  node.scrollTo({ top, behavior: smoothScroll() });
  return true;
}

const smoothScroll = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";

async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await reader.requestFullscreen();
  } catch {}
}

function scheduleProgress() {
  if (progressFrame) return;
  progressFrame = requestAnimationFrame(() => {
    progressFrame = 0;
    if (!reader.hidden) updateProgress();
  });
}

function readPrefs() {
  const prefs = { ...DEFAULTS };
  try {
    const legacy = localStorage.getItem(LEGACY_MODE_KEY);
    if (legacy === "page") prefs.mode = "page";
  } catch {}
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "null");
    if (raw && typeof raw === "object") Object.assign(prefs, raw);
  } catch {}
  return prefs;
}

function savePrefs() {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {}
}

function setPref(key, value) {
  if (key === "mode" && value === "page" && isVerticalFormat()) return;
  prefs = { ...prefs, [key]: value };
  if (key === "mode") readingMode = value === "page" ? "page" : "scroll";
  savePrefs();
  applyPrefs();
}

function applyPrefs() {
  reader.dataset.width = prefs.width;
  reader.dataset.gap = prefs.gap;
  applyMode();
}

function syncSettings() {
  const vertical = isVerticalFormat();
  for (const button of settingsPanel.querySelectorAll("[data-pref]")) {
    const pref = button.dataset.pref;
    const active =
      vertical && pref === "mode"
        ? readingMode === button.dataset.value
        : prefs[pref] === button.dataset.value;
    button.setAttribute("aria-pressed", String(active));
    button.disabled = vertical && button.dataset.pref === "mode" && button.dataset.value === "page";
  }
}

function closeSettings() {
  settingsPanel.hidden = true;
  settingsButton.setAttribute("aria-expanded", "false");
}
