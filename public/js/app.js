import { handleRoute, onRoute } from "./router.js";
import { initSearch, runSearch, showHome } from "./search.js";
import { closeSeries, initSeries, openSeriesFromParams } from "./series.js";
import { closeReader, initReader, openReaderFromParams } from "./reader.js";
import { initSourceFilter } from "./sources.js";

function route() {
  const url = new URL(location.href);

  if (url.pathname === "/read") {
    openReaderFromParams(url.searchParams);
    return;
  }
  closeReader(false);

  if (url.pathname === "/title") {
    openSeriesFromParams(url.searchParams);
    return;
  }
  closeSeries(false);

  if (url.pathname === "/search") {
    runSearch(url.searchParams);
    return;
  }
  showHome();
}

onRoute(route);
initSearch();
initSourceFilter();
initSeries();
initReader();
window.addEventListener("popstate", handleRoute);

route();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}
