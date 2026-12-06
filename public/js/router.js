let handler = () => {};

export function onRoute(fn) {
  handler = fn;
}

export function handleRoute() {
  handler();
}

export function go(path) {
  history.pushState({ from: location.pathname + location.search }, "", path);
  handler();
}

export function replace(path) {
  history.replaceState(null, "", path);
}

export function leave(path) {
  if (location.pathname !== path) return false;
  if (history.state?.from) {
    history.back();
    return true;
  }
  history.replaceState(null, "", "/");
  handler();
  return true;
}
