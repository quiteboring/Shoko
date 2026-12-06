import { filterGroups } from "./group.js";
import { el, redirectIcon, safeUrl } from "./dom.js";

export function createChapterList({ list, filter, onPick, sourceOf }) {
  let groups = [];
  let failures = [];
  let query = "";

  function draw() {
    list.replaceChildren();
    for (const failure of failures) list.append(el("p", "notice error", failure));

    const shown = filterGroups(groups, query);
    if (!shown.length) {
      list.append(el("p", "notice", query ? "No chapters match" : "No chapters found"));
      return;
    }
    for (const group of shown) list.append(row(group, onPick, sourceOf?.() ?? null));
  }

  filter?.addEventListener("input", () => {
    query = filter.value.trim();
    draw();
  });

  return {
    reset(nextGroups, nextFailures = []) {
      groups = nextGroups ?? [];
      failures = nextFailures;
      if (nextGroups === null) {
        list.replaceChildren(el("p", "notice", "Loading chapters"));
        return;
      }
      draw();
    },
    clearFilter() {
      query = "";
      if (filter) filter.value = "";
    },
  };
}

function shownSources(group, preferred) {
  if (!preferred) return group.sources;
  const own = group.sources.filter((chapter) => chapter.site === preferred);
  if (own.length) return own;
  return [
    group.sources.find((chapter) => !chapter.locked && !chapter.external) ?? group.sources[0],
  ];
}

function row(group, onPick, preferred) {
  const row = el("div", "chapter-group");
  row.append(el("span", "chapter-number", group.label));

  const sources = el("div", "chapter-sources");
  for (const chapter of shownSources(group, preferred)) {
    const linkable = /^https?:/i.test(chapter.url);
    const tag =
      chapter.locked && !linkable ? "span" : chapter.external || chapter.locked ? "a" : "button";
    const pill = el(tag, "source-pill");
    pill.textContent = chapter.locked ? `${chapter.siteName} · Locked` : chapter.siteName;
    if (linkable && (chapter.locked || chapter.external)) {
      pill.classList.add("is-redirect");
      pill.append(redirectIcon());
    }
    pill.title = chapter.locked
      ? `${chapter.title} — locked behind a paywall${linkable ? ", opens the source site so you can unlock it there" : ""}`
      : chapter.meta
        ? `${chapter.title} · ${chapter.meta}`
        : chapter.title;
    if (chapter.locked) {
      pill.classList.add("is-locked");
      if (linkable) {
        pill.href = safeUrl(chapter.url);
        pill.target = "_blank";
        pill.rel = "noopener noreferrer";
      }
    } else if (chapter.external) {
      pill.href = safeUrl(chapter.url);
      pill.target = "_blank";
      pill.rel = "noopener noreferrer";
    } else {
      pill.type = "button";
      pill.addEventListener("click", () => onPick(chapter));
    }
    sources.append(pill);
  }
  row.append(sources);
  return row;
}
