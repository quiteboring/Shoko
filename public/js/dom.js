export const byId = (id) => document.getElementById(id);

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function safeUrl(url) {
  return /^https?:\/\//i.test(url) ? url : "#";
}

export function icon(name) {
  const node = el("span", "icon icon-" + name);
  node.setAttribute("aria-hidden", "true");
  return node;
}

export function redirectIcon() {
  return icon("redirect");
}
