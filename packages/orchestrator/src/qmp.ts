// packages/orchestrator/src/qmp.ts
import { Socket } from "node:net";

// Минимальный клиент QMP (QEMU Machine Protocol) поверх TCP localhost.
// Handshake: greeting {"QMP":...} -> {"execute":"qmp_capabilities"} -> команды.
// Ответы сопоставляются командам по полю "id" (QMP его эхит обратно).
// Сообщения без "id", но с "event" — асинхронные события гипервизора.

type Pending = { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void };

export class QmpClient {
  private buf = "";
  private seq = 1;
  private pending = new Map<number, Pending>();
  private listeners = new Set<(event: string, data: Record<string, unknown>) => void>();
  private greetingWaiter: (() => void) | null = null;
  private closed = false;

  private constructor(private sock: Socket) {
    sock.on("data", (d) => this.onData(d.toString("utf8")));
    sock.on("error", () => this.failAll(new Error("QMP socket error")));
    sock.on("close", () => this.failAll(new Error("QMP socket closed")));
  }

  /** Подключение с ретраями: QMP-сокет появляется не сразу после spawn. */
  static async connect(port: number, timeoutMs = 20000): Promise<QmpClient> {
    const deadline = Date.now() + timeoutMs;
    let lastErr = "no attempt";
    while (Date.now() < deadline) {
      try {
        const sock = await new Promise<Socket>((resolve, reject) => {
          const s = new Socket();
          s.once("connect", () => resolve(s));
          s.once("error", (e) => reject(e));
          s.connect(port, "127.0.0.1");
        });
        const client = new QmpClient(sock);
        await client.waitGreeting(5000);
        await client.execute("qmp_capabilities");
        return client;
      } catch (e) {
        lastErr = e instanceof Error ? e.message : String(e);
        await new Promise((r) => setTimeout(r, 300));
      }
    }
    throw new Error(`QMP connect failed on :${port}: ${lastErr}`);
  }

  private waitGreeting(timeoutMs: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("QMP greeting timeout")), timeoutMs);
      this.greetingWaiter = () => {
        clearTimeout(t);
        resolve();
      };
    });
  }

  private onData(text: string): void {
    this.buf += text;
    let idx: number;
    while ((idx = this.buf.indexOf("\r\n")) >= 0 || (idx = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, idx).trim();
      this.buf = this.buf.slice(idx + (this.buf[idx] === "\r" ? 2 : 1));
      if (!line) continue;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue; // битая строка — пропускаем
      }
      if ("QMP" in msg) {
        this.greetingWaiter?.();
        this.greetingWaiter = null;
        continue;
      }
      if (typeof msg.id === "number") {
        const p = this.pending.get(msg.id);
        if (p) {
          this.pending.delete(msg.id);
          if ("error" in msg) {
            const err = msg.error as Record<string, unknown> | undefined;
            p.reject(new Error(`QMP error: ${String(err?.desc ?? JSON.stringify(msg.error))}`));
          } else {
            p.resolve((msg.return ?? {}) as Record<string, unknown>);
          }
        }
        continue;
      }
      if (typeof msg.event === "string") {
        for (const l of this.listeners) l(msg.event, (msg.data ?? {}) as Record<string, unknown>);
      }
    }
  }

  execute(command: string, args?: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (this.closed) return Promise.reject(new Error("QMP client closed"));
    const id = this.seq++;
    const payload: Record<string, unknown> = { execute: command, id };
    if (args) payload.arguments = args;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const t = setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`QMP timeout: ${command}`));
      }, 10000);
      // не держим процесс живым ради таймера
      t.unref?.();
      this.sock.write(JSON.stringify(payload) + "\n");
    });
  }

  onEvent(listener: (event: string, data: Record<string, unknown>) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private failAll(err: Error): void {
    if (this.closed) return;
    this.closed = true;
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
    for (const l of this.listeners) l("__closed", {});
  }

  close(): void {
    this.failAll(new Error("QMP client closed"));
    this.sock.destroy();
  }
}
