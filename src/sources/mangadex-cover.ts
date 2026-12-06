import { createHash } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { request } from "node:https";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const COOKIE_MS = 25 * 60 * 1000;

type Reply = { status: number; headers: IncomingHttpHeaders; body: Buffer };

let cookie = "";
let cookieUntil = 0;
let pending: Promise<string> | null = null;

function header(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function go(url: string, headers: Record<string, string> = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      { headers: { "User-Agent": UA, Accept: "*/*", Connection: "close", ...headers } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        );
        res.on("error", reject);
      },
    );
    req.setTimeout(60_000, () => req.destroy(new Error("mangadex timed out")));
    req.on("error", reject);
    req.end();
  });
}

function zeros(hash: Buffer): number {
  let count = 0;
  for (const byte of hash) {
    if (byte === 0) {
      count += 8;
      continue;
    }
    count += Math.clz32(byte) - 24;
    break;
  }
  return count;
}

function solve(token: string, difficulty: number, algorithm: string): string {
  for (let nonce = 0; ; nonce++) {
    if (
      zeros(
        createHash(algorithm)
          .update(token + nonce)
          .digest(),
      ) >= difficulty
    )
      return String(nonce);
  }
}

function parseChallenge(html: string): { token: string; difficulty: number; algorithm: string } {
  const token = html.match(/<pre id=c[^>]*>([^<]+)<\/pre>/)?.[1]?.trim() ?? "";
  const difficulty = Number(html.match(/<pre id=d[^>]*>(\d+)/)?.[1] ?? 0);
  const algorithm =
    Number(html.match(/<pre id=h[^>]*>(\d+)/)?.[1] ?? 256) === 512 ? "sha512" : "sha256";
  return { token, difficulty, algorithm };
}

async function verify(challengeUrl: string): Promise<string> {
  const page = await go(challengeUrl, { Accept: "text/html", Referer: "https://mangadex.org/" });
  const { token, difficulty, algorithm } = parseChallenge(page.body.toString("utf8"));
  if (!token || token.length < 60 || !difficulty) throw new Error("mangadex challenge unavailable");
  const nonce = solve(token, difficulty, algorithm);
  const submit = `${challengeUrl}${challengeUrl.includes("?") ? "&" : "?"}powblock=${nonce}&pbchal=${token}`;
  const solved = await go(submit, {
    Accept: "text/html",
    Referer: challengeUrl,
    Origin: "https://mangadex.org",
  });
  const jars = solved.headers["set-cookie"] ?? [];
  const jar = jars.map((entry: string) => entry.split(";")[0]).join("; ");
  if (solved.status !== 302 || !jar) throw new Error("mangadex challenge failed");
  return jar;
}

async function unlock(challengeUrl: string): Promise<void> {
  pending ??= verify(challengeUrl)
    .then((jar) => {
      cookie = jar;
      cookieUntil = Date.now() + COOKIE_MS;
      return jar;
    })
    .finally(() => {
      pending = null;
    });
  await pending;
}

function jar(): Record<string, string> {
  return cookie && Date.now() < cookieUntil ? { Cookie: cookie } : {};
}

export async function fetchMangadexCover(url: string): Promise<{ data: Buffer; type: string }> {
  let reply = await go(url, { Accept: "image/*", ...jar() });
  for (let attempt = 0; attempt < 2; attempt++) {
    const location = header(reply.headers.location);
    if (reply.status < 300 || reply.status >= 400 || !location) break;
    const next = new URL(location, url);
    if (next.pathname !== "/edge/challenge") break;
    await unlock(next.href);
    reply = await go(url, { Accept: "image/*", ...jar() });
  }
  const type = header(reply.headers["content-type"]) ?? "image/jpeg";
  if (reply.status !== 200 || !reply.body.length || !type.startsWith("image/")) {
    throw new Error(`mangadex cover ${reply.status}`);
  }
  return { data: reply.body, type };
}
