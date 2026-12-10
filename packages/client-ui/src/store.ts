// packages/client-ui/src/store.ts
// Центральное состояние UI: снапшот топологии, шаблоны, выделение,
// результаты диагностики, журнал событий. Без внешних state-менеджеров.

import { useSyncExternalStore } from "react";
import type {
  CaptureId,
  DiagnosticResult,
  LinkId,
  NodeId,
  NodeTemplate,
  OrchestratorEvent,
  Topology,
} from "@net-sim/contracts";
import { bridge, call } from "./transport";

export type Selection = { kind: "node"; id: NodeId } | { kind: "link"; id: LinkId } | null;

export interface UiState {
  connected: boolean;
  templates: NodeTemplate[];
  topology: Topology;
  selected: Selection;
  linkMode: boolean; // режим линковки: клик по двум узлам создаёт линк
  linkSource: NodeId | null; // первый выбранный узел в режиме линковки
  placeTemplate: NodeTemplate | null; // режим размещения: клик по canvas создаёт узел
  diagResults: Record<NodeId, DiagnosticResult>;
  attackLog: string[];
  captures: Record<LinkId, CaptureId>;
  statusLine: string;
  errLine: string | null;
}

const initial: UiState = {
  connected: false,
  templates: [],
  topology: { name: "untitled", nodes: [], links: [] },
  selected: null,
  linkMode: false,
  linkSource: null,
  placeTemplate: null,
  diagResults: {},
  attackLog: [],
  captures: {},
  statusLine: "orchestrator не подключён",
  errLine: null,
};

class Store {
  private state: UiState = initial;
  private listeners = new Set<() => void>();

  get = (): UiState => this.state;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  set(patch: Partial<UiState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  status(text: string): void {
    this.set({ statusLine: text });
  }

  error(text: string): void {
    this.set({ errLine: text, statusLine: `ошибка: ${text}` });
  }

  clearError(): void {
    if (this.state.errLine) this.set({ errLine: null });
  }

  /** Обёртка вызова: ловит ошибки в statusLine, возвращает undefined при сбое. */
  async run<R>(what: string, fn: () => Promise<R>): Promise<R | undefined> {
    try {
      this.clearError();
      const r = await fn();
      this.status(`${what}: ок`);
      return r;
    } catch (e) {
      this.error(`${what}: ${e instanceof Error ? e.message : String(e)}`);
      return undefined;
    }
  }

  async refreshTopology(): Promise<void> {
    const top = await call<Topology>({ type: "topology.get" });
    this.set({ topology: top });
  }

  /** Первичная инициализация: шаблоны + топология + подписка на события. */
  async init(): Promise<void> {
    const b = bridge();
    if (!b) {
      this.status("orchestrator не подключён — UI в режиме просмотра");
      return;
    }
    this.set({ connected: true });
    b.onEvent((ev) => this.onEvent(ev));
    const [templates, top] = await Promise.all([
      call<NodeTemplate[]>({ type: "template.list" }),
      call<Topology>({ type: "topology.get" }),
    ]);
    this.set({ templates, topology: top, statusLine: "готов" });
  }

  private onEvent(ev: OrchestratorEvent): void {
    switch (ev.type) {
      case "vm.status": {
        const nodes = this.state.topology.nodes.map((n) =>
          n.id === ev.nodeId ? { ...n, state: ev.state, uptimeSec: ev.uptimeSec } : n,
        );
        this.set({ topology: { ...this.state.topology, nodes } });
        break;
      }
      case "console.data":
        dispatchConsole(ev.nodeId, ev.data);
        break;
      case "topology.event": {
        if (ev.kind === "link.changed") {
          // link.add/remove/setUp уже вернулись в UI — просто обновим снапшот
          void this.refreshTopology().catch(() => undefined);
        }
        const p = ev.payload as Record<string, unknown>;
        this.status(`событие: ${ev.kind}${p.nodeId ? ` (${String(p.nodeId)})` : ""}`);
        break;
      }
      case "capture.ready":
        this.status(`capture готов: ${ev.path}`);
        break;
      case "diagnostic.result":
        this.set({ diagResults: { ...this.state.diagResults, [ev.nodeId]: ev.result } });
        break;
      case "attack.progress": {
        const line = `[${ev.stage}] ${ev.attackId}: ${ev.detail}`;
        this.set({ attackLog: [...this.state.attackLog.slice(-199), line] });
        break;
      }
    }
  }
}

export const store = new Store();

export function useUi(): UiState {
  return useSyncExternalStore(store.subscribe, store.get);
}

// ---------- потоки консолей (вне React-state: высокая частота) ----------

const consoleSinks = new Map<NodeId, Set<(data: string) => void>>();

export function subscribeConsole(nodeId: NodeId, fn: (data: string) => void): () => void {
  let set = consoleSinks.get(nodeId);
  if (!set) {
    set = new Set();
    consoleSinks.set(nodeId, set);
  }
  set.add(fn);
  return () => {
    set.delete(fn);
    if (set.size === 0) consoleSinks.delete(nodeId);
  };
}

function dispatchConsole(nodeId: NodeId, data: string): void {
  const set = consoleSinks.get(nodeId);
  if (!set) return;
  for (const fn of set) fn(data);
}
