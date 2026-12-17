// packages/contracts/src/index.ts
// net-sim Desktop v3 — общие контракты между client-ui (sub-A) и orchestrator (sub-B)
// Транспорт: Electron IPC или localhost WebSocket (решает app-electron).
// Правила: без DOM/Node-зависимостей, только чистые типы. Меняет только chief.

// ---------- Базовые идентификаторы ----------

export type NodeId = string;
export type LinkId = string;
export type TemplateId = string;
export type CaptureId = string;

// ---------- Узлы и шаблоны ----------

export type NodeType = "router" | "switch" | "host" | "firewall" | "attacker" | "victim";

export type VmState = "stopped" | "starting" | "running" | "paused" | "stopping" | "crashed";

export type ImageSource = "bundled" | "author" | "imported";

export interface NodeTemplate {
  id: TemplateId;
  name: string;
  type: NodeType;
  image: string;                  // имя файла в images/, qcow2/raw
  source: ImageSource;
  license: string;
  ramMb: number;
  cpus: number;
  maxInterfaces: number;
  console: { kind: "serial"; port: number | "auto" };
  /** Встроенный узел без образа VM (реализуется внутри orchestrator). */
  builtin?: "l2-switch";
  defaultCreds?: { user: string; pass: string };
  notes?: string;
}

export interface NodeInstance {
  id: NodeId;
  templateId: TemplateId;
  label: string;
  x: number;                      // позиция на canvas
  y: number;
  state: VmState;
  uptimeSec: number;
}

// ---------- Линки и топология ----------

export interface LinkEnd {
  nodeId: NodeId;
  iface: number;                  // индекс интерфейса внутри VM
}

export interface Link {
  id: LinkId;
  a: LinkEnd;
  b: LinkEnd;
  up: boolean;
  captureActive: boolean;
}

export interface Topology {
  name: string;
  nodes: NodeInstance[];
  links: Link[];
}

// ---------- IPC: renderer -> orchestrator ----------

export type OrchestratorRequest =
  | { type: "ping" }                  // рукопожатие: проверка, что на порту именно orchestrator
  | { type: "vm.create"; templateId: TemplateId; label: string; x: number; y: number }
  | { type: "vm.delete"; nodeId: NodeId }
  | { type: "vm.start"; nodeId: NodeId }
  | { type: "vm.stop"; nodeId: NodeId }
  | { type: "vm.pause"; nodeId: NodeId }
  | { type: "vm.resume"; nodeId: NodeId }
  | { type: "link.add"; a: LinkEnd; b: LinkEnd }
  | { type: "link.remove"; linkId: LinkId }
  | { type: "link.setUp"; linkId: LinkId; up: boolean }
  | { type: "capture.start"; linkId: LinkId }
  | { type: "capture.stop"; captureId: CaptureId }
  | { type: "console.input"; nodeId: NodeId; data: string }
  | { type: "diagnostic.run"; nodeId: NodeId; check: DiagnosticCheck; targetNodeId?: NodeId }
  | { type: "attack.run"; attackId: string; attackerNodeId: NodeId; targetNodeId: NodeId }
  | { type: "topology.save"; name: string }
  | { type: "topology.load"; name: string }
  | { type: "topology.get" }            // текущий снапшот топологии (при старте UI)
  | { type: "template.list" }           // список шаблонов для палитры
  | { type: "image.import"; filePath: string }
  | { type: "curriculum.index" }        // учебный трек: индекс уроков
  | { type: "curriculum.theory"; lessonId: string }; // markdown теории урока

export interface OrchestratorResponse<T = unknown> {
  ok: boolean;
  error?: string;
  data?: T;
}

// ---------- IPC: orchestrator -> renderer (события) ----------

export type OrchestratorEvent =
  | { type: "vm.status"; nodeId: NodeId; state: VmState; uptimeSec: number }
  | { type: "console.data"; nodeId: NodeId; data: string }        // utf8 chunk консоли
  | { type: "topology.event"; kind: "vm.booted" | "vm.crashed" | "link.changed"; payload: unknown }
  | { type: "capture.ready"; captureId: CaptureId; path: string } // путь к .pcap
  | { type: "diagnostic.result"; nodeId: NodeId; result: DiagnosticResult }
  | { type: "attack.progress"; attackId: string; stage: string; detail: string };

// ---------- AI-tutor / диагностика ----------

export type DiagnosticCheck =
  | "connectivity"      // доступность цели
  | "interfaces"        // интерфейсы подняты и адреса верны
  | "routes"            // таблица маршрутизации
  | "attack-success"    // атака достигла цели (для лаб атак)
  | "defense-active";   // защита активна (атака больше не проходит)

export interface DiagnosticStep {
  name: string;
  passed: boolean;
  detail: string;
  consoleOutput?: string;         // реальный вывод команды из консоли VM
}

export interface DiagnosticResult {
  passed: boolean;
  summary: string;
  steps: DiagnosticStep[];
  hint?: string;
}

// ---------- Библиотека атак ----------

export type AttackId =
  | "arp-spoof"
  | "mac-flood"
  | "dhcp-starvation"
  | "syn-flood"
  | "dns-spoof"
  | "mitm"
  | "vlan-hopping"
  | "brute-force";

export interface AttackPreset {
  id: AttackId;
  name: string;
  description: string;
  minAttackers: number;           // сколько attacker-нод нужно
  estimatedSec: number;           // оценка длительности
}

// ---------- Сценарии и учебный трек ----------

export interface ScenarioChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface Scenario {
  name: string;
  description: string;
  topology: Topology;
  startupConfigs?: Record<NodeId, string[]>;  // команды, вводимые в консоль после boot
  checklist: ScenarioChecklistItem[];
}

export interface CurriculumLesson {
  id: string;
  level: 1 | 2 | 3 | 4 | 5;
  title: string;
  theoryFile: string;             // markdown в curriculum/
  scenario?: string;              // имя сценария для лабы
  quiz?: Array<{ q: string; a: string[]; correct: number }>;
}

export interface CurriculumLevel {
  level: number;
  title: string;
}

/** Индекс учебного трека (curriculum/index.json), отдаёт orchestrator. */
export interface CurriculumIndex {
  title: string;
  levels: CurriculumLevel[];
  lessons: CurriculumLesson[];
}
