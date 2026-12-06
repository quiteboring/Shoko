import { request } from "node:https";

const FIREFOX_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0";

export async function getHtml(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: {
      "User-Agent": FIREFOX_UA,
      Accept: "text/html,application/xhtml+xml",
      "Accept-Language": "en-US,en;q=0.9",
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} from ${new URL(url).hostname}`);
  return res.text();
}

export function getHtmlRaw(url: string, headers: Record<string, string>): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = request(url, { headers: { "Accept-Encoding": "identity", ...headers } }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        resolve(getHtmlRaw(new URL(res.headers.location, url).href, headers));
        return;
      }
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        if (status < 200 || status >= 300) {
          reject(new Error(`${status} ${res.statusMessage ?? ""} from ${new URL(url).hostname}`));
          return;
        }
        resolve(Buffer.concat(chunks).toString("utf8"));
      });
    });
    req.setTimeout(15_000, () =>
      req.destroy(new Error(`request timed out for ${new URL(url).hostname}`)),
    );
    req.on("error", reject);
    req.end();
  });
}

export async function getJson(url: string, headers: Record<string, string> = {}): Promise<any> {
  const res = await fetch(url, {
    headers: {
      "User-Agent": FIREFOX_UA,
      Accept: "application/json",
      "Accept-Language": "en-US,en;q=0.9",
      ...headers,
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} from ${new URL(url).hostname}`);
  return res.json();
}

export async function postJson(
  url: string,
  headers: Record<string, string> = {},
  body?: unknown,
): Promise<any> {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "User-Agent": FIREFOX_UA,
      Accept: "application/json",
      "Accept-Language": "en-US,en;q=0.9",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} from ${new URL(url).hostname}`);
  return res.json();
}

export async function postForm(
  url: string,
  form: Record<string, string>,
  referer?: string,
): Promise<any> {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "User-Agent": FIREFOX_UA,
      Accept: "application/json, text/javascript, */*; q=0.01",
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "X-Requested-With": "XMLHttpRequest",
      ...(referer ? { Referer: referer } : {}),
    },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} from ${new URL(url).hostname}`);
  return res.json();
}
