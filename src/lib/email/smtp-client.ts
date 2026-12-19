/**
 * Minimal SMTP client for Cloudflare Workers (cloudflare:sockets).
 * Supports implicit TLS (465) and STARTTLS (587), AUTH PLAIN / LOGIN.
 * MIME is built by nodemailer's stream transport (RFC-compliant encoding
 * for accents etc.). Passwords are never included in errors or logs.
 */

export interface SmtpSocket {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  /** Upgrade a "starttls" socket to TLS. */
  startTls?: () => SmtpSocket;
  close: () => Promise<void> | void;
}

export type SmtpConnect = (
  host: string,
  port: number,
  secureTransport: "on" | "starttls",
) => Promise<SmtpSocket>;

export interface SmtpSendOptions {
  host: string;
  port: number;
  user: string;
  pass: string;
  /** Envelope sender (bare address). */
  mailFrom: string;
  rcptTo: string;
  /** Full RFC 5322 message (CRLF line endings). */
  message: Uint8Array;
  /** Hostname announced in EHLO. */
  heloName?: string;
  timeoutMs?: number;
  connect?: SmtpConnect;
}

export class SmtpError extends Error {
  constructor(
    message: string,
    /** Phase where it failed; "data-end" means delivery is uncertain. */
    readonly phase:
      | "connect"
      | "greeting"
      | "ehlo"
      | "tls"
      | "auth"
      | "envelope"
      | "data"
      | "data-end",
    readonly code?: number,
  ) {
    super(message);
    this.name = "SmtpError";
  }
}

/** Real Workers transport. Dynamic specifier keeps Next/webpack from resolving it. */
export const workersConnect: SmtpConnect = async (host, port, secureTransport) => {
  // Dynamic specifier so webpack / OpenNext esbuild do not try to bundle
  // the Workers built-in. Wrangler resolves `cloudflare:sockets` at deploy.
  const specifier = "cloudflare:sockets";
  let connect: (typeof import("cloudflare:sockets"))["connect"];
  try {
    ({ connect } = await import(/* webpackIgnore: true */ specifier));
  } catch (err) {
    throw new SmtpError(
      `SMTP sockets are unavailable in this runtime (${err instanceof Error ? err.message : "error"})`,
      "connect",
    );
  }
  const socket = connect(
    { hostname: host, port },
    { secureTransport, allowHalfOpen: false },
  );
  await socket.opened;
  return socket;
};

const enc = new TextEncoder();
const dec = new TextDecoder();

function b64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function assertAddress(addr: string): string {
  if (!/^[^\s<>\r\n"]+@[^\s<>\r\n"]+$/.test(addr)) {
    throw new SmtpError("Invalid email address", "envelope");
  }
  return addr;
}

/** Dot-stuff a CRLF message and append the terminator. */
export function dotStuff(message: Uint8Array): Uint8Array {
  const text = Array.from(message, (b) => String.fromCharCode(b)).join("");
  let body = text.replace(/\r?\n/g, "\r\n");
  if (body.startsWith(".")) body = "." + body;
  body = body.replace(/\r\n\./g, "\r\n..");
  if (!body.endsWith("\r\n")) body += "\r\n";
  body += ".\r\n";
  const out = new Uint8Array(body.length);
  for (let i = 0; i < body.length; i++) out[i] = body.charCodeAt(i) & 0xff;
  return out;
}

type Reply = { code: number; lines: string[] };

class Session {
  private buf = "";
  private reader: ReadableStreamDefaultReader<Uint8Array>;
  private writer: WritableStreamDefaultWriter<Uint8Array>;
  constructor(
    public socket: SmtpSocket,
    private timeoutMs: number,
    private phase: { current: SmtpError["phase"] },
  ) {
    this.reader = socket.readable.getReader();
    this.writer = socket.writable.getWriter();
  }

  /** Release stream locks, upgrade to TLS, and re-attach to the secure socket. */
  upgradeTls() {
    const upgrade = this.socket.startTls;
    if (!upgrade) throw new SmtpError("TLS upgrade unsupported", "tls");
    this.reader.releaseLock();
    this.writer.releaseLock();
    const secure = upgrade.call(this.socket);
    this.socket = secure;
    this.buf = "";
    this.reader = secure.readable.getReader();
    this.writer = secure.writable.getWriter();
  }

  private async readChunk(): Promise<string> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, rej) => {
      timer = setTimeout(
        () => rej(new SmtpError("SMTP server timed out", this.phase.current)),
        this.timeoutMs,
      );
    });
    try {
      const r = await Promise.race([this.reader.read(), timeout]);
      if (r.done) {
        throw new SmtpError("SMTP connection closed unexpectedly", this.phase.current);
      }
      return dec.decode(r.value, { stream: true });
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async reply(): Promise<Reply> {
    const lines: string[] = [];
    for (;;) {
      let nl: number;
      while ((nl = this.buf.indexOf("\n")) === -1) this.buf += await this.readChunk();
      const line = this.buf.slice(0, nl).replace(/\r$/, "");
      this.buf = this.buf.slice(nl + 1);
      const m = /^(\d{3})([ -])(.*)$/.exec(line);
      if (!m) continue;
      lines.push(m[3] ?? "");
      if (m[2] === " ") return { code: Number(m[1]), lines };
    }
  }

  async write(data: string | Uint8Array): Promise<void> {
    await this.writer.write(typeof data === "string" ? enc.encode(data) : data);
  }

  async cmd(line: string): Promise<Reply> {
    await this.write(`${line}\r\n`);
    return this.reply();
  }

  async close() {
    try {
      this.reader.releaseLock();
      this.writer.releaseLock();
    } catch {
      /* already released */
    }
    try {
      await this.socket.close();
    } catch {
      /* ignore */
    }
  }
}

function fail(r: Reply, phase: SmtpError["phase"], what: string): never {
  throw new SmtpError(`${what}: ${r.code} ${r.lines.join(" ").slice(0, 200)}`, phase, r.code);
}

/** Send one message. Resolves with the server's final reply text. */
async function smtpSendInner(
  opts: SmtpSendOptions,
  phase: { current: SmtpError["phase"] },
): Promise<{ reply: string }> {
  const mailFrom = assertAddress(opts.mailFrom);
  const rcptTo = assertAddress(opts.rcptTo);
  const connect = opts.connect ?? workersConnect;
  const implicitTls = opts.port === 465;
  phase.current = "connect";
  let socket: SmtpSocket;
  try {
    socket = await connect(opts.host, opts.port, implicitTls ? "on" : "starttls");
  } catch (err) {
    throw new SmtpError(
      `Could not connect to ${opts.host}:${opts.port} (${err instanceof Error ? err.message : "error"})`,
      "connect",
    );
  }
  const s = new Session(socket, opts.timeoutMs ?? 20_000, phase);
  const helo = opts.heloName?.replace(/[^a-zA-Z0-9.-]/g, "") || "hermes.local";
  try {
    phase.current = "greeting";
    const greet = await s.reply();
    if (greet.code !== 220) fail(greet, "greeting", "SMTP greeting");

    phase.current = "ehlo";
    let ehlo = await s.cmd(`EHLO ${helo}`);
    if (ehlo.code !== 250) fail(ehlo, "ehlo", "EHLO rejected");

    if (!implicitTls) {
      phase.current = "tls";
      if (!ehlo.lines.some((l) => /^STARTTLS\b/i.test(l))) {
        throw new SmtpError("Server does not offer STARTTLS", "tls");
      }
      const st = await s.cmd("STARTTLS");
      if (st.code !== 220) fail(st, "tls", "STARTTLS rejected");
      s.upgradeTls();
      phase.current = "ehlo";
      ehlo = await s.cmd(`EHLO ${helo}`);
      if (ehlo.code !== 250) fail(ehlo, "ehlo", "EHLO rejected after TLS");
    }

    phase.current = "auth";
    const mechs = ehlo.lines
      .filter((l) => /^AUTH\b/i.test(l))
      .join(" ")
      .toUpperCase();
    if (mechs.includes("PLAIN") || !mechs) {
      const token = b64(enc.encode(`\0${opts.user}\0${opts.pass}`));
      const a = await s.cmd(`AUTH PLAIN ${token}`);
      if (a.code !== 235) fail(a, "auth", "SMTP login failed");
    } else if (mechs.includes("LOGIN")) {
      const a1 = await s.cmd("AUTH LOGIN");
      if (a1.code !== 334) fail(a1, "auth", "SMTP login failed");
      const a2 = await s.cmd(b64(enc.encode(opts.user)));
      if (a2.code !== 334) fail(a2, "auth", "SMTP login failed");
      const a3 = await s.cmd(b64(enc.encode(opts.pass)));
      if (a3.code !== 235) fail(a3, "auth", "SMTP login failed");
    } else {
      throw new SmtpError("Server offers no supported AUTH method (PLAIN/LOGIN)", "auth");
    }

    phase.current = "envelope";
    const mf = await s.cmd(`MAIL FROM:<${mailFrom}>`);
    if (mf.code !== 250) fail(mf, "envelope", "Sender rejected");
    const rt = await s.cmd(`RCPT TO:<${rcptTo}>`);
    if (rt.code !== 250 && rt.code !== 251) fail(rt, "envelope", "Recipient rejected");
    phase.current = "data";
    const d = await s.cmd("DATA");
    if (d.code !== 354) fail(d, "data", "DATA rejected");

    await s.write(dotStuff(opts.message));
    phase.current = "data-end";
    let done: Reply;
    try {
      done = await s.reply();
    } catch (err) {
      throw new SmtpError(
        `No confirmation after sending the message (${err instanceof Error ? err.message : "error"}); it may have been delivered`,
        "data-end",
      );
    }
    if (done.code !== 250) fail(done, "data", "Message rejected");
    await s.cmd("QUIT").catch(() => undefined);
    return { reply: done.lines.join(" ").slice(0, 200) };
  } finally {
    await s.close();
  }
}

/** Send one message; the whole exchange is bounded by `totalTimeoutMs` (default 45s). */
export async function smtpSend(
  opts: SmtpSendOptions & { totalTimeoutMs?: number },
): Promise<{ reply: string }> {
  const phase: { current: SmtpError["phase"] } = { current: "connect" };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, rej) => {
    timer = setTimeout(
      () =>
        rej(
          new SmtpError(
            phase.current === "data-end"
              ? "SMTP exchange timed out after DATA; the message may have been delivered"
              : "SMTP exchange timed out",
            phase.current,
          ),
        ),
      opts.totalTimeoutMs ?? 45_000,
    );
  });
  try {
    return await Promise.race([smtpSendInner(opts, phase), limit]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
