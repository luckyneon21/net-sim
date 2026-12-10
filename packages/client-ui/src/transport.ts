// packages/client-ui/src/transport.ts
// Транспорт до orchestrator. Renderer не ходит по TCP напрямую:
// мост предоставляет app-electron через preload как window.netsim.
// Контракт моста: request() возвращает OrchestratorResponse (ok/data/error),
// onEvent() подписывает на поток OrchestratorEvent.

import type { OrchestratorEvent, OrchestratorRequest, OrchestratorResponse } from "@net-sim/contracts";

export interface NetSimBridge {
  request(req: OrchestratorRequest): Promise<OrchestratorResponse>;
  onEvent(cb: (ev: OrchestratorEvent) => void): () => void;
}

declare global {
  interface Window {
    netsim?: NetSimBridge;
  }
}

export function bridge(): NetSimBridge | null {
  return window.netsim ?? null;
}

/** Вызов orchestrator с развёртыванием ok/error в Promise-семантику. */
export async function call<R = unknown>(req: OrchestratorRequest): Promise<R> {
  const b = bridge();
  if (!b) throw new Error("orchestrator не подключён (нет window.netsim — запусти через app-electron)");
  const resp = await b.request(req);
  if (!resp.ok) throw new Error(resp.error ?? "неизвестная ошибка orchestrator");
  return resp.data as R;
}
