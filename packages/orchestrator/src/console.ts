// packages/orchestrator/src/console.ts
import { Socket } from "node:net";
import type { NodeId, OrchestratorEvent } from "@net-sim/contracts";

// Консоль-мост: QEMU -serial tcp:127.0.0.1:PORT,server,nowait <-> IPC.
// Ретранслирует вывод в UI (console.data) и держит ring buffer хвоста
// вывода для диагностики (парсинг ответов на команды).
export class ConsoleBridge {
  private sock: Socket | null = null;
  private buf = "";
  private maxBuf = 256 * 1024;
  private listeners = new Set<(data: string) => void>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;

  constructor(
    private nodeId: NodeId,
    private port: number,
    private emit: (ev: OrchestratorEvent) => void,
  ) {}

  start(): void {
    this.stopped = false;
    this.connect();
  }

  private connect(): void {
    if (this.stopped) return;
    const s = new Socket();
    let settled = false;
    s.connect(this.port, "127.0.0.1");
    s.on("connect", () => {
      this.sock = s;
    });
    s.on("data", (d) => {
      const text = d.toString("utf8");
      this.buf += text;
      if (this.buf.length > this.maxBuf) this.buf = this.buf.slice(-this.maxBuf);
      this.emit({ type: "console.data", nodeId: this.nodeId, data: text });
      for (const l of this.listeners) l(text);
    });
    const retry = () => {
      if (settled) return;
      settled = true;
      this.sock = null;
      if (!this.stopped) {
        this.reconnectTimer = setTimeout(() => this.connect(), 1000);
      }
    };
    s.on("close", retry);
    s.on("error", retry);
  }

  write(data: string): void {
    this.sock?.write(data);
  }

  /** Подписка на входящие данные; возвращает функцию отписки. */
  onData(listener: (data: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  tail(): string {
    return this.buf;
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.sock?.destroy();
    this.listeners.clear();
  }
}

// Выполнить команду в консоли VM и дождаться вывода по маркеру завершения.
// Работает поверх serial-консоли: команда эхом возвращается, затем вывод,
// затем маркер. Таймаут — не ошибка, а «вывода больше не будет».
export async function runConsoleCommand(
  bridge: ConsoleBridge,
  cmd: string,
  timeoutMs = 8000,
): Promise<string> {
  const marker = `__NS_DONE_${Math.random().toString(36).slice(2)}__`;
  return new Promise((resolve) => {
    let out = "";
    const timer = setTimeout(() => {
      off();
      resolve(clean(out, marker));
    }, timeoutMs);
    timer.unref?.();
    const off = bridge.onData((d) => {
      out += d;
      if (out.includes(marker)) {
        clearTimeout(timer);
        off();
        resolve(clean(out, marker));
      }
    });
    bridge.write(`${cmd} ; echo ${marker}\n`);
  });
}

function clean(raw: string, marker: string): string {
  const cut = raw.indexOf(marker);
  let s = cut >= 0 ? raw.slice(0, cut) : raw;
  // первая строка — эхо самой команды
  const nl = s.indexOf("\n");
  if (nl >= 0) s = s.slice(nl + 1);
  return s.trim();
}
