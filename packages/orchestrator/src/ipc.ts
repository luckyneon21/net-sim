// packages/orchestrator/src/ipc.ts
import { createServer, type Socket } from "node:net";
import type { OrchestratorEvent, OrchestratorRequest } from "@net-sim/contracts";

// IPC-транспорт: newline-delimited JSON по TCP localhost (порт 47110).
// Запрос:  {"id":1, "type":"vm.start", ...}   (OrchestratorRequest + id)
// Ответ:   {"id":1, "ok":true, "data":...}    (id + OrchestratorResponse)
// Событие: {"event": {"type":"vm.status", ...}}
//
// Electron main-процесс подключается сюда клиентом и мостит в renderer.
export class IpcServer {
  private sockets = new Set<Socket>();
  private handler: ((req: OrchestratorRequest) => Promise<unknown>) | null = null;

  constructor(private port: number) {}

  onRequest(handler: (req: OrchestratorRequest) => Promise<unknown>): void {
    this.handler = handler;
  }

  start(): Promise<void> {
    return new Promise((resolve, reject) => {
      const srv = createServer((sock) => this.onConnection(sock));
      // Без обработчика "error" занятый порт ронял процесс сырым стеком
      // (unhandled 'error' event). Даём понятное сообщение и код выхода 1.
      srv.once("error", (e: NodeJS.ErrnoException) => {
        if (e.code === "EADDRINUSE") {
          reject(new Error(
            `порт ${this.port} уже занят другим приложением — ` +
            `закрой его или задай другой порт (NETSIM_IPC_PORT)`,
          ));
        } else {
          reject(e);
        }
      });
      srv.listen(this.port, "127.0.0.1", () => resolve());
    });
  }

  private onConnection(sock: Socket): void {
    this.sockets.add(sock);
    let buf = "";
    sock.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      let idx: number;
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 1);
        if (line.trim()) void this.dispatch(line, sock);
      }
    });
    const drop = () => this.sockets.delete(sock);
    sock.on("close", drop);
    sock.on("error", drop);
  }

  private async dispatch(line: string, sock: Socket): Promise<void> {
    let msg: OrchestratorRequest & { id?: number };
    try {
      msg = JSON.parse(line) as OrchestratorRequest & { id?: number };
    } catch {
      this.send(sock, { ok: false, error: "bad json" });
      return;
    }
    const { id, ...req } = msg;
    try {
      if (!this.handler) throw new Error("no handler");
      const data = await this.handler(req as OrchestratorRequest);
      this.send(sock, { id, ok: true, data });
    } catch (e) {
      this.send(sock, { id, ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }

  private send(sock: Socket, obj: Record<string, unknown>): void {
    try {
      sock.write(JSON.stringify(obj) + "\n");
    } catch {
      // сокет умер — удалится по close
    }
  }

  /** Событие во все подключённые клиенты (renderer через Electron-мост). */
  broadcast(ev: OrchestratorEvent): void {
    const line = JSON.stringify({ event: ev }) + "\n";
    for (const s of this.sockets) {
      try {
        s.write(line);
      } catch {
        // ignore
      }
    }
  }
}
