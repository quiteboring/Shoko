import { connect as connectTcp, type Socket } from "node:net";
import { connect as connectTls } from "node:tls";

export type RespValue = string | number | null | Error | RespValue[];

type Parsed = { value: RespValue; end: number };

type Target = {
  host: string;
  port: number;
  tls: boolean;
  username: string;
  password: string;
  db: number | null;
};

type Pending = {
  resolve: (value: RespValue) => void;
  reject: (error: Error) => void;
};

const CONNECT_TIMEOUT_MS = 3_000;

export class RespClient {
  private readonly target: Target;
  private socket: Socket | null = null;
  private buffer: Buffer = Buffer.alloc(0);
  private pending: Pending[] = [];
  private opening: Promise<void> | null = null;

  constructor(url: string) {
    this.target = parseTarget(url);
  }

  get connected(): boolean {
    return this.socket !== null;
  }

  get host(): string {
    return this.target.host;
  }

  async open(): Promise<void> {
    if (this.socket) return;
    if (this.opening) return this.opening;
    this.opening = this.connect().finally(() => {
      this.opening = null;
    });
    return this.opening;
  }

  send(args: string[]): Promise<RespValue> {
    const socket = this.socket;
    if (!socket) return Promise.reject(new Error("redis is not connected"));

    return new Promise<RespValue>((resolve, reject) => {
      this.pending.push({ resolve, reject });
      socket.write(encodeCommand(args));
    });
  }

  close(): void {
    this.fail(new Error("redis connection closed"));
  }

  private async connect(): Promise<void> {
    const socket = this.target.tls
      ? connectTls({ host: this.target.host, port: this.target.port, servername: this.target.host })
      : connectTcp({ host: this.target.host, port: this.target.port });

    socket.setNoDelay(true);
    socket.setKeepAlive(true, 30_000);

    await new Promise<void>((resolve, reject) => {
      const event = this.target.tls ? "secureConnect" : "connect";
      const timer = setTimeout(() => reject(new Error("connect timeout")), CONNECT_TIMEOUT_MS);
      const finish = (error?: Error) => {
        clearTimeout(timer);
        socket.off(event, ready);
        socket.off("error", failed);
        if (error) reject(error);
        else resolve();
      };
      const ready = () => finish();
      const failed = (error: Error) => finish(error);
      socket.once(event, ready);
      socket.once("error", failed);
    }).catch((error: unknown) => {
      socket.removeAllListeners();
      socket.destroy();
      throw error;
    });

    socket.on("data", (chunk) => this.receive(chunk));
    socket.on("error", (error) => this.fail(error));
    socket.on("close", () => this.fail(new Error("redis connection closed")));
    this.socket = socket;

    try {
      if (this.target.password) {
        const auth = this.target.username
          ? ["AUTH", this.target.username, this.target.password]
          : ["AUTH", this.target.password];
        await this.send(auth);
      }
      if (this.target.db !== null) await this.send(["SELECT", String(this.target.db)]);
    } catch (error) {
      this.fail(error instanceof Error ? error : new Error(String(error)));
      throw error;
    }
  }

  private receive(chunk: Buffer): void {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;

    while (this.pending.length) {
      const parsed = parseReply(this.buffer, 0);
      if (!parsed) return;

      this.buffer = this.buffer.subarray(parsed.end);
      const next = this.pending.shift() as Pending;
      if (parsed.value instanceof Error) next.reject(parsed.value);
      else next.resolve(parsed.value);
    }

    this.buffer = Buffer.alloc(0);
  }

  private fail(error: Error): void {
    const socket = this.socket;
    if (!socket) return;

    this.socket = null;
    this.buffer = Buffer.alloc(0);
    socket.destroy();

    const pending = this.pending;
    this.pending = [];
    for (const item of pending) item.reject(error);
  }
}

function encodeCommand(args: string[]): Buffer {
  const parts: Buffer[] = [Buffer.from(`*${args.length}\r\n`, "ascii")];
  for (const arg of args) {
    const bytes = Buffer.from(arg, "utf8");
    parts.push(Buffer.from(`$${bytes.length}\r\n`, "ascii"), bytes, Buffer.from("\r\n", "ascii"));
  }
  return Buffer.concat(parts);
}

function parseReply(buffer: Buffer, start: number): Parsed | null {
  if (start >= buffer.length) return null;

  const lineEnd = buffer.indexOf("\r\n", start);
  if (lineEnd === -1) return null;

  const marker = buffer[start];
  const line = buffer.toString("utf8", start + 1, lineEnd);
  const next = lineEnd + 2;

  switch (marker) {
    case 0x2b: // +
      return { value: line, end: next };
    case 0x2d: // -
      return { value: new Error(line), end: next };
    case 0x3a: // :
      return { value: Number(line), end: next };
    case 0x24: {
      // $
      const length = Number(line);
      if (length < 0) return { value: null, end: next };
      if (buffer.length < next + length + 2) return null;
      return { value: buffer.toString("utf8", next, next + length), end: next + length + 2 };
    }
    case 0x2a: {
      // *
      const count = Number(line);
      if (count < 0) return { value: null, end: next };
      const items: RespValue[] = [];
      let cursor = next;
      for (let index = 0; index < count; index++) {
        const parsed = parseReply(buffer, cursor);
        if (!parsed) return null;
        items.push(parsed.value);
        cursor = parsed.end;
      }
      return { value: items, end: cursor };
    }
    default:
      return null;
  }
}

function parseTarget(raw: string): Target {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error("invalid redis url");
  }

  if (url.protocol !== "redis:" && url.protocol !== "rediss:") {
    throw new Error("invalid redis url");
  }

  const dbPath = url.pathname.replace(/^\//, "");

  return {
    host: url.hostname,
    port: Number(url.port) || 6379,
    tls: url.protocol === "rediss:" || /\.upstash\.io$/i.test(url.hostname),
    username: decode(url.username),
    password: decode(url.password),
    db: dbPath ? Number(dbPath) || null : null,
  };
}

function decode(value: string): string {
  if (!value) return "";
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
