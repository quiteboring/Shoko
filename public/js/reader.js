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
const readerBar = document.querySelector(".reader-bar");
const readerHud = byId("reader-hud");
const readerHudCount = byId("reader-hud-count");
const readerHudChapters = byId("reader-hud-chapters");
const readerHudChapterLabel = byId("reader-hud-chapter-label");
const readerHudPrev = byId("reader-hud-prev");
const readerHudNext = byId("reader-hud-next");
const readerHudSettings = byId("reader-hud-settings");
const readerHudFullscreen = byId("reader-hud-fullscreen");
const readerHudClose = byId("reader-hud-close");

const PREFS_KEY = "shoko:reader-prefs";
const LEGACY_MODE_KEY = "shoko:reader-mode";
const DEFAULTS = { mode: "scroll", width: "normal", gap: "on", motion: "snap", direction: "ltr" };
const TALL_RATIO = 1.6;
const MOBILE_QUERY = window.matchMedia("(max-width: 640px)");
const HUD_HIDE_MS = 4000;
const TAP_SLOP = 12;
const TAP_MS = 450;

const settingsPanel = byId("reader-settings-panel");
const settingsButton = byId("reader-settings");
const readerMotionRow = byId("reader-motion-row");
const readerDirectionRow = byId("reader-direction-row");
let prefs = readPrefs();
let readingMode = prefs.mode === "page" ? "page" : "scroll";
let pageNodes = [];
let pageCount = 0;
let pageIndex = 0;
let progressFrame = 0;
let wheelTurn = 0;
let hudTimer = 0;
let press = null;
let pageScrollAt = 0;
let pagesReversed = false;
let pagesBusy = false;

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

  readerHudChapters.addEventListener("click", () => {
    hideHud();
    openPicker();
  });
  readerHudPrev.addEventListener("click", () => goSibling(1));
  readerHudNext.addEventListener("click", () => goSibling(-1));
  readerHudSettings.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleSettings();
  });
  readerHudFullscreen.addEventListener("click", () => toggleFullscreen());
  readerHudClose.addEventListener("click", () => closeReader());

  readerSources.addEventListener("change", () => pickSource(readerSources.value));

  settingsButton.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleSettings();
  });

  settingsPanel.addEventListener("click", (event) => {
    const button = event.target.closest("[data-pref]");
    if (button) setPref(button.dataset.pref, button.dataset.value);
  });

  document.addEventListener("click", (event) => {
    if (settingsPanel.hidden) return;
    if (event.target.closest("#reader-settings, #reader-settings-panel, #reader-hud-settings"))
      return;
    closeSettings();
  });

  readerFullscreen.addEventListener("click", () => toggleFullscreen());

  reader.addEventListener("click", onReaderClick);
  reader.addEventListener("pointerdown", onPointerDown);
  reader.addEventListener("pointermove", onPointerMove);
  reader.addEventListener("pointercancel", () => {
    press = null;
  });
  readerPages.addEventListener("wheel", onWheel, { passive: false });
  reader.addEventListener("scroll", onReaderScroll, { passive: true, capture: true });
  document.addEventListener("keydown", onKeydown);
  window.addEventListener("resize", () => {
    if (!settingsPanel.hidden) placeSettings();
    if (readingMode === "page" && !reader.hidden) showPage(pageIndex, "auto");
  });
  MOBILE_QUERY.addEventListener("change", () => hideHud());
  applyPrefs();
}

function onPointerDown(event) {
  if (!MOBILE_QUERY.matches || event.button !== 0) return;
  press = { x: event.clientX, y: event.clientY, at: performance.now(), moved: false };
}

function onPointerMove(event) {
  if (!press) return;
  if (
    Math.abs(event.clientX - press.x) > TAP_SLOP ||
    Math.abs(event.clientY - press.y) > TAP_SLOP
  ) {
    press.moved = true;
  }
}

function takeTap() {
  const tap = press;
  press = null;
  if (!tap) return true;
  return !tap.moved && performance.now() - tap.at <= TAP_MS;
}

function onReaderClick(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  if (
    target.closest(
      ".reader-bar, .reader-hud, .settings-panel, .reader-foot, button, a, input, select, textarea",
    )
  ) {
    return;
  }
  const mobile = MOBILE_QUERY.matches;
  if (mobile && !takeTap()) return;

  if (readingMode === "page" && pageCount) {
    if (mobile) return toggleHud();
    const ratio = event.clientX / Math.max(1, window.innerWidth);
    const forward = prefs.direction === "rtl" ? ratio < 0.4 : ratio >= 0.4;
    if (forward) nextPage();
    else previousPage();
    return;
  }

  if (mobile) toggleHud();
}

function onReaderScroll(event) {
  const pageTrack = readingMode === "page" && event.target === readerPages;
  const programmatic = pageTrack && performance.now() - pageScrollAt < 700;
  if (!programmatic) hideHud();
  if (pageTrack && !programmatic) syncPageFromScroll();
  scheduleProgress();
}

function pickSource(url) {
  const group = state.reading ? state.readingGroups[state.reading.index] : null;
  const entry = group?.sources.find((candidate) => candidate.url === url);
  if (entry) openReader(entry);
  else renderSourcePicker();
}

function showHud() {
  if (!MOBILE_QUERY.matches || reader.hidden) return;
  readerHud.classList.add("is-open");
  readerHud.setAttribute("aria-hidden", "false");
  clearHudTimer();
  hudTimer = window.setTimeout(() => {
    hudTimer = 0;
    if (settingsPanel.hidden) hideHud();
  }, HUD_HIDE_MS);
}

function hideHud() {
  clearHudTimer();
  readerHud.classList.remove("is-open");
  readerHud.setAttribute("aria-hidden", "true");
  closeSettings();
}

function clearHudTimer() {
  if (!hudTimer) return;
  window.clearTimeout(hudTimer);
  hudTimer = 0;
}

function toggleHud() {
  if (readerHud.classList.contains("is-open")) hideHud();
  else showHud();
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
    const rtl = prefs.direction === "rtl";
    const forward = [rtl ? "ArrowLeft" : "ArrowRight", "ArrowDown", " ", "PageDown"];
    const back = [rtl ? "ArrowRight" : "ArrowLeft", "ArrowUp", "PageUp"];
    if (forward.includes(event.key)) {
      event.preventDefault();
      nextPage();
    } else if (back.includes(event.key)) {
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
  hideHud();
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  pickerTitle.textContent = state.seriesTitle || "Chapters";
  pickerList.clearFilter();
  pickerList.reset(state.readingGroups, state.chapterFailures);
  picker.showModal();
  if (!MOBILE_QUERY.matches && !window.matchMedia("(pointer: coarse)").matches) {
    byId("picker-filter").focus();
  } else {
    byId("picker-close").focus();
  }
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
  press = null;
  pagesReversed = false;
  if (picker.open) picker.close();
  closeSettings();
  document.title = `${chapter.title} — Shoko`;
  readerSeries.textContent = chapter.title;
  readerHudChapterLabel.textContent = chapter.title || "Chapters";
  readerHudChapters.setAttribute(
    "aria-label",
    `Open the chapter list — ${chapter.title || "chapters"}`,
  );
  readerTitle.textContent = state.seriesTitle || chapter.title;
  readerTitleLink.href = titleUrl() ?? "/";
  readerProgressBar.style.transform = "scaleX(0)";
  pagesBusy = true;
  readerPages.replaceChildren(loadingNote("Loading pages"));
  reader.hidden = false;
  document.documentElement.classList.add("locked");
  reader.scrollTop = 0;
  updateReaderNav();
  applyMode();
  if (readerHud.classList.contains("is-open")) showHud();

  try {
    const data = await loadPages(chapter);
    if (run !== state.readerRun) return;
    renderPages(data.pages);
  } catch (error) {
    if (run !== state.readerRun) return;
    pageCount = 0;
    pagesBusy = false;
    readerPages.replaceChildren(noteFor(error.message, chapter));
    updateReaderNav();
    updateProgress();
  }
}

function loadingNote(text) {
  const note = el("div", "reader-loading");
  note.setAttribute("role", "status");
  note.append(el("span", "reader-spinner"), el("p", "reader-note", text));
  return note;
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
  pagesReversed = false;

  if (!urls.length) {
    pagesBusy = false;
    readerPages.append(el("p", "reader-note", "No pages found — open the source"));
    updateReaderNav();
    updateProgress();
    return;
  }

  const renderRun = state.readerRun;
  let firstSettled = false;
  const settleFirst = () => {
    if (firstSettled || renderRun !== state.readerRun) return;
    firstSettled = true;
    pagesBusy = false;
    updateReaderNav();
  };

  urls.forEach((url, index) => {
    const page = el("div", "page is-loading");
    const spinner = el("span", "page-spinner");
    spinner.setAttribute("aria-hidden", "true");
    const image = el("img");
    image.src = mediaUrl(url);
    image.alt = `Page ${index + 1}`;
    image.loading = index < 2 ? "eager" : "lazy";
    image.decoding = "async";
    image.referrerPolicy = "no-referrer";

    const settle = () => {
      page.classList.remove("is-loading");
      spinner.remove();
    };
    const fail = () => {
      settle();
      image.replaceWith(el("p", "reader-note", `Page ${index + 1} unavailable`));
      scheduleProgress();
      if (index === 0) settleFirst();
    };
    const loaded = () => {
      settle();
      markTall(page);
      scheduleProgress();
      if (index === 0) settleFirst();
    };

    image.addEventListener("error", fail);
    image.addEventListener("load", loaded);
    page.append(spinner, image);
    pageNodes.push(page);
    readerPages.append(page);

    if (image.complete) image.naturalWidth ? loaded() : fail();
  });

  applyMode();
}

export function closeReader(navigate = true) {
  state.readerRun++;
  state.reading = null;
  pageNodes = [];
  pageCount = 0;
  pageIndex = 0;
  press = null;
  pagesBusy = false;
  hideHud();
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
  readerHudChapters.disabled = !hasContext || !state.readingGroups.length;
  readerHudPrev.disabled = !previous;
  readerHudNext.disabled = !next;
  readerFoot.hidden = !hasContext || pagesBusy;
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
  readingMode = prefs.mode === "page" ? "page" : "scroll";
  const vertical = isVerticalFormat();
  if (vertical) readingMode = "scroll";
  const paged = readingMode === "page";
  reader.classList.toggle("mode-page", paged);
  readerPages.classList.toggle("mode-page", paged);
  orderPages(paged && prefs.direction === "rtl");
  syncSettings();

  if (!paged) {
    readerPages.scrollLeft = 0;
    updateProgress();
    return;
  }
  pageNodes.forEach(markTall);
  showPage(pageIndex, "auto");
  reader.scrollTop = 0;
}

function orderPages(reverse) {
  if (!pageNodes.length || reverse === pagesReversed) return;
  pagesReversed = reverse;
  const ordered = reverse ? [...pageNodes].reverse() : pageNodes;
  for (const node of ordered) readerPages.append(node);
  readerPages.scrollLeft = 0;
}

function activatePage(index) {
  const clamped = Math.min(Math.max(index, 0), pageCount - 1);
  const changed = clamped !== pageIndex;
  pageIndex = clamped;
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

function showPage(index, behavior = "auto") {
  if (!pageCount) {
    pageIndex = 0;
    updateProgress();
    return;
  }
  activatePage(index);
  const node = pageNodes[pageIndex];
  if (node) {
    pageScrollAt = performance.now();
    readerPages.scrollTo({ left: node.offsetLeft, behavior });
  }
}

function syncPageFromScroll() {
  if (readingMode !== "page" || !pageCount) return;
  const left = readerPages.scrollLeft;
  let nearest = 0;
  let distance = Infinity;
  for (let index = 0; index < pageNodes.length; index++) {
    const delta = Math.abs(pageNodes[index].offsetLeft - left);
    if (delta < distance) {
      distance = delta;
      nearest = index;
    }
  }
  if (nearest !== pageIndex) activatePage(nearest);
}

function updateProgress() {
  if (!pageCount) {
    readerProgressBar.style.transform = "scaleX(0)";
    readerCount.textContent = "";
    readerHudCount.textContent = "";
    return;
  }

  if (readingMode === "page") {
    readerCount.textContent = `${pageIndex + 1} / ${pageCount}`;
    readerHudCount.textContent = `Page ${pageIndex + 1} / ${pageCount}`;
    readerProgressBar.style.transform = `scaleX(${(pageIndex + 1) / pageCount})`;
    return;
  }

  pageIndex = visiblePage();
  const max = reader.scrollHeight - reader.clientHeight;
  const ratio = max > 0 ? Math.min(1, Math.max(0, reader.scrollTop / max)) : 1;
  readerCount.textContent = `${pageIndex + 1} / ${pageCount}`;
  readerHudCount.textContent = `Page ${pageIndex + 1} / ${pageCount}`;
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
  if (prefs.motion !== "scroll") prefs.motion = "snap";
  if (prefs.direction !== "rtl") prefs.direction = "ltr";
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
  reader.dataset.motion = prefs.motion === "scroll" ? "scroll" : "snap";
  reader.dataset.direction = prefs.direction === "rtl" ? "rtl" : "ltr";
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
  readerMotionRow.hidden = readingMode !== "page";
  readerDirectionRow.hidden = readingMode !== "page";
}

function toggleSettings() {
  settingsPanel.hidden = !settingsPanel.hidden;
  syncSettingsExpanded();
  if (!settingsPanel.hidden) {
    placeSettings();
    showHud();
  }
}

function placeSettings() {
  if (MOBILE_QUERY.matches) {
    settingsPanel.style.removeProperty("top");
    return;
  }
  settingsPanel.style.top = `${Math.ceil(readerBar.getBoundingClientRect().bottom) + 1}px`;
}

function syncSettingsExpanded() {
  const expanded = String(!settingsPanel.hidden);
  settingsButton.setAttribute("aria-expanded", expanded);
  readerHudSettings.setAttribute("aria-expanded", expanded);
}

function closeSettings() {
  settingsPanel.hidden = true;
  syncSettingsExpanded();
}
