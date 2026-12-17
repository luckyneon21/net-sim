// packages/orchestrator/src/index.ts
// net-sim Desktop — orchestrator: точка входа sidecar-процесса.
// Поднимает IPC-сервер (TCP localhost:47110), реестр шаблонов и диспетчер
// запросов от UI. Состояние — in-memory + JSON-файлы топологий в data/.

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  NodeInstance,
  NodeId,
  OrchestratorEvent,
  OrchestratorRequest,
  Topology,
} from "@net-sim/contracts";
import { TemplateRegistry } from "./templates";
import { VmManager } from "./vm";
import { BuiltinSwitchManager } from "./builtinSwitch";
import { LinkManager } from "./links";
import { ConsoleBridge } from "./console";
import { CaptureManager } from "./capture";
import { AttackManager } from "./attacks";
import { Diagnostics } from "./diagnostics";
import { CurriculumService } from "./curriculum";
import { IpcServer } from "./ipc";
import { PortAllocator } from "./ports";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..", ".."); // корень репо
const DATA_DIR = process.env.NETSIM_DATA_DIR ?? join(ROOT, "data");
const TEMPLATES_DIR = process.env.NETSIM_TEMPLATES_DIR ?? join(ROOT, "templates");
const IMAGES_DIR = process.env.NETSIM_IMAGES_DIR ?? join(ROOT, "images");
const TOPOLOGIES_DIR = join(DATA_DIR, "topologies");
const CAPTURES_DIR = join(DATA_DIR, "captures");
const SCENARIOS_DIR = process.env.NETSIM_SCENARIOS_DIR ?? join(ROOT, "scenarios");
const PRESETS_PATH = process.env.NETSIM_PRESETS_PATH ?? join(SCENARIOS_DIR, "attack-presets.json");
const CURRICULUM_DIR = process.env.NETSIM_CURRICULUM_DIR ?? join(ROOT, "curriculum");
const IPC_PORT = Number(process.env.NETSIM_IPC_PORT ?? 47110);

mkdirSync(TOPOLOGIES_DIR, { recursive: true });

// Имя топологии — только безопасные символы (уходит в путь файла).
function safeName(name: string): string {
  if (!/^[\w][\w.-]*$/.test(name)) throw new Error(`недопустимое имя топологии: ${name}`);
  return name;
}

// Файл сценария (scenarios/*.json) имеет обёртку Scenario { topology, ... } —
// достаём собственно топологию; файлы из data/topologies — уже Topology.
function unwrapTopology(raw: unknown): Topology {
  const obj = raw as { topology?: Topology; nodes?: unknown };
  if (obj.topology && typeof obj.topology === "object") return obj.topology;
  return raw as Topology;
}

// ---------- состояние ----------

const nodes = new Map<NodeId, NodeInstance>();
const consoles = new Map<NodeId, ConsoleBridge>();
let nodeSeq = 1;
let topologyName = "untitled";

const emit = (ev: OrchestratorEvent) => ipc.broadcast(ev);

const templates = new TemplateRegistry(TEMPLATES_DIR);
const vms = new VmManager(
  IMAGES_DIR,
  new PortAllocator(21000), // QMP
  new PortAllocator(20000), // serial console
  emit,
);
const builtinSwitches = new BuiltinSwitchManager(emit);
const links = new LinkManager(vms, new PortAllocator(22000), emit, builtinSwitches);
const captures = new CaptureManager(CAPTURES_DIR, vms, links, emit);
const attacks = new AttackManager(consoles, emit, PRESETS_PATH);
const diagnostics = new Diagnostics(consoles, attacks, emit);
const curriculum = new CurriculumService(CURRICULUM_DIR);
const ipc = new IpcServer(IPC_PORT);

function snapshotTopology(): Topology {
  const nodeList: NodeInstance[] = [...nodes.values()].map((n) => {
    const h = vms.has(n.id) ? vms.get(n.id) : null;
    const uptimeSec = h ? vms.uptimeSec(h) : builtinSwitches.uptimeSec(n.id);
    return { ...n, state: h?.state ?? n.state, uptimeSec };
  });
  return { name: topologyName, nodes: nodeList, links: links.list() };
}

// ---------- диспетчер запросов ----------

async function handle(req: OrchestratorRequest): Promise<unknown> {
  switch (req.type) {
    case "ping":
      // Рукопожатие: OrchClient проверяет, что на порту именно orchestrator,
      // а не сторонний процесс, случайно занявший 47110.
      return { pong: true, app: "net-sim-orchestrator", ts: Date.now() };
    case "vm.create": {
      const t = templates.get(req.templateId);
      const nodeId: NodeId = `node-${nodeSeq++}`;
      if (t.builtin === "l2-switch") {
        // Встроенный свитч: без образа и QEMU, запущен сразу и всегда.
        builtinSwitches.create(nodeId, req.label);
        nodes.set(nodeId, {
          id: nodeId,
          templateId: req.templateId,
          label: req.label,
          x: req.x,
          y: req.y,
          state: "running",
          uptimeSec: 0,
        });
        return { nodeId };
      }
      vms.create(nodeId, t, req.label);
      const inst: NodeInstance = {
        id: nodeId,
        templateId: req.templateId,
        label: req.label,
        x: req.x,
        y: req.y,
        state: "stopped",
        uptimeSec: 0,
      };
      nodes.set(nodeId, inst);
      return { nodeId };
    }

    case "vm.start": {
      // Встроенный свитч не требует запуска — он активен всегда.
      if (builtinSwitches.has(req.nodeId)) return { ok: true, alreadyRunning: true };
      const plans = vms.nicPlansFor(req.nodeId);
      await vms.start(req.nodeId, plans);
      if (!consoles.has(req.nodeId)) {
        const h = vms.get(req.nodeId);
        const bridge = new ConsoleBridge(req.nodeId, h.consolePort, emit);
        bridge.start();
        consoles.set(req.nodeId, bridge);
      }
      return { ok: true };
    }

    case "vm.stop":
      // Остановить встроенный свитч нельзя (это не VM) — no-op, как у GNS3.
      if (builtinSwitches.has(req.nodeId)) return { ok: true, builtin: true };
      await vms.stop(req.nodeId);
      return { ok: true };

    case "vm.pause":
      if (builtinSwitches.has(req.nodeId)) return { ok: true, builtin: true };
      await vms.pause(req.nodeId);
      return { ok: true };

    case "vm.resume":
      if (builtinSwitches.has(req.nodeId)) return { ok: true, builtin: true };
      await vms.resume(req.nodeId);
      return { ok: true };

    case "vm.delete": {
      consoles.get(req.nodeId)?.stop();
      consoles.delete(req.nodeId);
      if (builtinSwitches.has(req.nodeId)) {
        builtinSwitches.destroy(req.nodeId);
      } else {
        await vms.delete(req.nodeId);
      }
      nodes.delete(req.nodeId);
      return { ok: true };
    }

    case "link.add": {
      const link = await links.add(req.a, req.b);
      return { linkId: link.id };
    }

    case "link.remove":
      await links.remove(req.linkId);
      return { ok: true };

    case "link.setUp":
      await links.setUp(req.linkId, req.up);
      return { ok: true };

    case "capture.start":
      return captures.start(req.linkId);

    case "capture.stop":
      return captures.stop(req.captureId);

    case "console.input": {
      const c = consoles.get(req.nodeId);
      if (!c) {
        throw new Error(
          builtinSwitches.has(req.nodeId)
            ? "у встроенного свитча нет консоли — это не VM, настраивать нечего"
            : `нет консоли узла ${req.nodeId}`,
        );
      }
      c.write(req.data);
      return { ok: true };
    }

    case "diagnostic.run":
      return diagnostics.run(req.nodeId, req.check, req.targetNodeId);

    case "attack.run":
      return attacks.run(req.attackId, req.attackerNodeId, req.targetNodeId);

    case "topology.get":
      return snapshotTopology();

    case "template.list":
      return templates.list();

    case "curriculum.index":
      return curriculum.getIndex();

    case "curriculum.theory":
      return curriculum.getTheory(req.lessonId);

    case "topology.save": {
      const name = safeName(req.name);
      const path = join(TOPOLOGIES_DIR, `${name}.json`);
      writeFileSync(path, JSON.stringify(snapshotTopology(), null, 2));
      return { path };
    }

    case "topology.load": {
      const name = safeName(req.name);
      // сначала сохранённые пользователем, затем встроенные сценарии
      let path = join(TOPOLOGIES_DIR, `${name}.json`);
      if (!existsSync(path)) path = join(SCENARIOS_DIR, `${name}.json`);
      if (!existsSync(path)) throw new Error(`топология не найдена: ${name}`);
      const top = unwrapTopology(JSON.parse(readFileSync(path, "utf8")));
      // выгружаем текущие VM и консоли — загрузка должна быть идемпотентной
      // (повторная загрузка той же топологии не должна падать на занятых id)
      for (const c of consoles.values()) c.stop();
      consoles.clear();
      for (const h of vms.all()) {
        try {
          if (h.state === "running" || h.state === "paused") await vms.stop(h.nodeId);
        } catch { /* best effort */ }
        try {
          await vms.delete(h.nodeId);
        } catch { /* best effort */ }
      }
      nodes.clear();
      builtinSwitches.destroyAll();
      topologyName = top.name;
      for (const n of top.nodes) {
        const t = templates.get(n.templateId);
        if (t.builtin === "l2-switch") {
          builtinSwitches.create(n.id, n.label);
          nodes.set(n.id, { ...n, state: "running", uptimeSec: 0 });
        } else {
          vms.create(n.id, t, n.label);
          nodes.set(n.id, { ...n, state: "stopped", uptimeSec: 0 });
        }
        const seq = /^node-(\d+)$/.exec(n.id)?.[1];
        if (seq && Number(seq) >= nodeSeq) nodeSeq = Number(seq) + 1;
      }
      links.restore(top.links);
      return snapshotTopology();
    }

    case "image.import": {
      if (!existsSync(req.filePath)) throw new Error(`файл не найден: ${req.filePath}`);
      const dest = join(IMAGES_DIR, basename(req.filePath));
      mkdirSync(IMAGES_DIR, { recursive: true });
      copyFileSync(req.filePath, dest);
      return { path: dest };
    }

    default: {
      // exhaustiveness: если contracts расширят, а тут забудут — упадём явно
      const neverReq: never = req;
      throw new Error(`неизвестный запрос: ${JSON.stringify(neverReq)}`);
    }
  }
}

// ---------- старт ----------

async function main(): Promise<void> {
  const n = templates.load();
  ipc.onRequest(handle);
  await ipc.start();
  console.log(`[orchestrator] templates: ${n} (${TEMPLATES_DIR})`);
  console.log(`[orchestrator] scenarios: ${SCENARIOS_DIR}`);
  console.log(`[orchestrator] images:  ${IMAGES_DIR}`);
  console.log(`[orchestrator] data:    ${DATA_DIR}`);
  console.log(`[orchestrator] IPC:     tcp://127.0.0.1:${IPC_PORT}`);

  const shutdown = async () => {
    console.log("[orchestrator] shutdown: останавливаю VM...");
    for (const h of vms.all()) {
      try {
        if (h.state === "running" || h.state === "paused") await vms.stop(h.nodeId);
      } catch {
        // best effort
      }
    }
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

main().catch((e) => {
  console.error("[orchestrator] fatal:", e);
  process.exit(1);
});
