const PROXY_HOSTS = ["philiascans.org", "cmzcdn.org", "uploads.mangadex.org"];

function isProxied(hostname) {
  return PROXY_HOSTS.some((suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`));
}

export function mediaUrl(url) {
  try {
    const parsed = new URL(url, location.href);
    if (isProxied(parsed.hostname)) return `/img?url=${encodeURIComponent(parsed.href)}`;
  } catch {
  }
  return url;
}
