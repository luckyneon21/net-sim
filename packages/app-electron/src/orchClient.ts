// packages/app-electron/src/orchClient.ts
// TCP-клиент к orchestrator (NDJSON, 127.0.0.1:47110).
// Запросы сопоставляются ответам по "id"; строки с "event" — широковещательные
// события, пересылаются в renderer.

import { Socket } from "node:net";
import type { OrchestratorEvent, OrchestratorRequest, OrchestratorResponse } from "@net-sim/contracts";

type Pending = { resolve: (r: OrchestratorResponse) => void; reject: (e: Error) => void };

export class OrchClient {
  private sock: Socket | null = null;
  private buf = "";
  private seq = 1;
  private pending = new Map<number, Pending>();
  private eventListeners = new Set<(ev: OrchestratorEvent) => void>();
  private readyPromise: Promise<void> | null = null;

  constructor(private port: number) {}

  /** Подключение с ретраями: orchestrator стартует как child-процесс. */
  ready(timeoutMs = 15000): Promise<void> {
    if (!this.readyPromise) {
      // При неудаче сбрасываем кэш: следующий ready() должен начать
      // подключение заново, а не вернуть старый отклонённый промис.
      this.readyPromise = this.connectLoop(timeoutMs).catch((e) => {
        this.readyPromise = null;
        throw e;
      });
    }
    return this.readyPromise;
  }

  private async connectLoop(timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    let lastErr = "no attempt";
    while (Date.now() < deadline) {
      try {
        await this.tryConnect();
        return;
      } catch (e) {
        lastErr = e instanceof Error ? e.message : String(e);
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    throw new Error(`orchestrator IPC недоступен на :${this.port}: ${lastErr}`);
  }

  private tryConnect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const s = new Socket();
      s.once("connect", () => {
        this.sock = s;
        s.on("data", (d) => this.onData(d.toString("utf8")));
        s.on("close", () => this.onClosed());
        s.on("error", () => this.onClosed());
        // Рукопожатие: порт 47110 может занять сторонний процесс — убеждаемся,
        // что на той стороне отвечает именно orchestrator, иначе пробуем дальше.
        const timer = setTimeout(() => {
          cleanup();
          s.destroy();
          reject(new Error("нет ответа на ping — на порту не orchestrator"));
        }, 1500);
        timer.unref?.();
        const id = this.seq++;
        const cleanup = () => {
          clearTimeout(timer);
          this.pending.delete(id);
        };
        this.pending.set(id, {
          resolve: (r) => {
            cleanup();
            const data = r.data as { pong?: boolean } | undefined;
            if (r.ok && data?.pong) resolve();
            else {
              s.destroy();
              reject(new Error("на порту отвечает не orchestrator"));
            }
          },
          reject: (e) => {
            cleanup();
            reject(e);
          },
        });
        s.write(JSON.stringify({ id, type: "ping" }) + "\n");
      });
      s.once("error", (e) => reject(e));
      s.connect(this.port, "127.0.0.1");
    });
  }

  private onClosed(): void {
    this.sock = null;
    const err = new Error("orchestrator IPC соединение потеряно");
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
    this.readyPromise = null; // следующий ready() переподключится
  }

  private onData(text: string): void {
    this.buf += text;
    let idx: number;
    while ((idx = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, idx).trim();
      this.buf = this.buf.slice(idx + 1);
      if (!line) continue;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }
      if ("event" in msg) {
        const ev = msg.event as OrchestratorEvent;
        for (const l of this.eventListeners) l(ev);
        continue;
      }
      if (typeof msg.id === "number") {
        const p = this.pending.get(msg.id);
        if (p) {
          this.pending.delete(msg.id);
          p.resolve(msg as unknown as OrchestratorResponse);
        }
      }
    }
  }

  request(req: OrchestratorRequest): Promise<OrchestratorResponse> {
    const sock = this.sock;
    if (!sock) return Promise.reject(new Error("orchestrator не подключён"));
    const id = this.seq++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const t = setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`orchestrator timeout: ${req.type}`));
      }, 120000); // vm.start может занимать десятки секунд (boot + QMP)
      t.unref?.();
      sock.write(JSON.stringify({ id, ...req }) + "\n");
    });
  }

  onEvent(cb: (ev: OrchestratorEvent) => void): () => void {
    this.eventListeners.add(cb);
    return () => this.eventListeners.delete(cb);
  }

  close(): void {
    this.sock?.destroy();
    this.sock = null;
  }
}
