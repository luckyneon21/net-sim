// packages/orchestrator/src/vm.ts
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { LinkId, NodeId, NodeTemplate, OrchestratorEvent, VmState } from "@net-sim/contracts";
import { QmpClient } from "./qmp";
import { PortAllocator } from "./ports";

// Жизненный цикл VM: spawn qemu-system-x86_64 из шаблона, QMP stop/cont/quit,
// горячее добавление/удаление сетевых интерфейсов (netdev socket + virtio-net).

export interface NicHandle {
  linkId: LinkId;
  netId: string; // netdev id в QEMU
  devId: string; // device id в QEMU
  port: number;  // localhost-порт socket-линка
  role: "listen" | "connect";
}

export interface VmHandle {
  nodeId: NodeId;
  template: NodeTemplate;
  label: string;
  state: VmState;
  proc: ChildProcess | null;
  qmp: QmpClient | null;
  qmpPort: number;
  consolePort: number;
  startedAt: number; // ms epoch, 0 если не запущена
  nics: NicHandle[];
  stopping: boolean; // маркер штатной остановки (не crash)
}

// План линка для одной стороны: какие CLI-аргументы/идентификаторы использовать.
export interface NicPlan {
  linkId: LinkId;
  netId: string;
  devId: string;
  port: number;
  role: "listen" | "connect";
}

export function nicCliArgs(plan: NicPlan): string[] {
  const netdev =
    plan.role === "listen"
      ? `socket,id=${plan.netId},listen=:${plan.port}`
      : `socket,id=${plan.netId},connect=127.0.0.1:${plan.port}`;
  return ["-netdev", netdev, "-device", `virtio-net-pci,netdev=${plan.netId},id=${plan.devId}`];
}

type Accel = "kvm" | "whpx" | "tcg";

export class VmManager {
  private vms = new Map<NodeId, VmHandle>();

  constructor(
    private imagesDir: string,
    private qmpPorts: PortAllocator,
    private consolePorts: PortAllocator,
    private emit: (ev: OrchestratorEvent) => void,
  ) {}

  create(nodeId: NodeId, template: NodeTemplate, label: string): VmHandle {
    if (this.vms.has(nodeId)) throw new Error(`узел уже существует: ${nodeId}`);
    const h: VmHandle = {
      nodeId,
      template,
      label,
      state: "stopped",
      proc: null,
      qmp: null,
      qmpPort: this.qmpPorts.alloc(),
      consolePort: this.consolePorts.alloc(),
      startedAt: 0,
      nics: [],
      stopping: false,
    };
    this.vms.set(nodeId, h);
    return h;
  }

  get(nodeId: NodeId): VmHandle {
    const h = this.vms.get(nodeId);
    if (!h) throw new Error(`узел не найден: ${nodeId}`);
    return h;
  }

  has(nodeId: NodeId): boolean {
    return this.vms.has(nodeId);
  }

  all(): VmHandle[] {
    return [...this.vms.values()];
  }

  private detectAccel(): Accel {
    if (process.platform === "linux" && existsSync("/dev/kvm")) return "kvm";
    if (process.platform === "win32") return "whpx";
    return "tcg"; // медленно, но работает везде
  }

  private buildArgs(h: VmHandle, accel: Accel, nicPlans: NicPlan[]): string[] {
    const imagePath = join(this.imagesDir, h.template.image);
    const args = [
      "-machine", `accel=${accel}`,
      "-cpu", accel === "kvm" ? "host" : "max",
      "-m", String(h.template.ramMb),
      "-smp", String(h.template.cpus),
      "-drive", `file=${imagePath},if=virtio,format=qcow2,media=disk`,
      "-snapshot", // лабораторный режим: базовый образ не изменяется
      "-display", "none",
      "-vga", "none",
      "-monitor", "none",
      "-nic", "none", // нет NAT по умолчанию: сеть только через socket-линки (изоляция)
      "-serial", `tcp:127.0.0.1:${h.consolePort},server,nowait`,
      "-qmp", `tcp:127.0.0.1:${h.qmpPort},server,nowait`,
    ];
    for (const p of nicPlans) args.push(...nicCliArgs(p));
    return args;
  }

  /** Запуск VM. nicPlans — линки, у которых пир уже запущен (или listen-стороны). */
  async start(nodeId: NodeId, nicPlans: NicPlan[] = []): Promise<void> {
    const h = this.get(nodeId);
    if (h.state === "running" || h.state === "starting") return;
    const imagePath = join(this.imagesDir, h.template.image);
    if (!existsSync(imagePath)) {
      throw new Error(
        `образ не найден: ${imagePath}. Собери образы: scripts/build-images.sh ${h.template.id}`,
      );
    }
    const qemuBin = process.env.QEMU_BIN ?? "qemu-system-x86_64";
    let accel = this.detectAccel();

    for (let attempt = 0; attempt < 2; attempt++) {
      this.setState(h, "starting");
      const args = this.buildArgs(h, accel, nicPlans);
      let proc: ChildProcess;
      try {
        proc = spawn(qemuBin, args, { stdio: ["ignore", "pipe", "pipe"] });
      } catch (e) {
        throw new Error(`не удалось запустить QEMU (${qemuBin}): ${errText(e)}. Установи QEMU и добавь в PATH.`);
      }
      h.proc = proc;
      h.stopping = false;

      let earlyExit = false;
      let stderrTail = "";
      proc.stderr?.on("data", (d: Buffer) => {
        stderrTail = (stderrTail + d.toString("utf8")).slice(-4096);
      });
      proc.on("exit", (code) => {
        earlyExit = true;
        h.proc = null;
        if (h.stopping) {
          this.setState(h, "stopped");
        } else {
          this.setState(h, "crashed");
          this.emit({ type: "topology.event", kind: "vm.crashed", payload: { nodeId, code, stderrTail } });
        }
      });
      proc.on("error", (e) => {
        earlyExit = true;
        this.setState(h, "crashed");
        this.emit({ type: "topology.event", kind: "vm.crashed", payload: { nodeId, error: errText(e) } });
      });

      try {
        h.qmp = await QmpClient.connect(h.qmpPort, 20000);
        h.qmp.onEvent((event) => {
          if (event === "__closed" && h.state === "running") {
            this.setState(h, "crashed");
            this.emit({ type: "topology.event", kind: "vm.crashed", payload: { nodeId, reason: "qmp closed" } });
          }
        });
        h.startedAt = Date.now();
        this.setState(h, "running");
        this.emit({ type: "topology.event", kind: "vm.booted", payload: { nodeId } });
        return;
      } catch (e) {
        // QMP не поднялся — вероятно, QEMU упал на старте (например, нет WHPX)
        h.qmp = null;
        if (attempt === 0 && accel === "whpx") {
          accel = "tcg"; // fallback: без аппаратного ускорения, но работает
          continue;
        }
        const detail = stderrTail.trim() || (e instanceof Error ? e.message : String(e));
        this.setState(h, "crashed");
        throw new Error(`VM ${nodeId} не стартовала (accel=${accel}): ${detail}`);
      }
      void earlyExit;
    }
  }

  async stop(nodeId: NodeId): Promise<void> {
    const h = this.get(nodeId);
    if (h.state === "stopped" || h.state === "stopping") return;
    this.setState(h, "stopping");
    h.stopping = true;
    try {
      if (h.qmp) await h.qmp.execute("quit");
    } catch {
      // QMP недоступен — убиваем процесс
    }
    // ждём graceful до 5 секунд, затем SIGKILL
    const deadline = Date.now() + 5000;
    while (h.proc && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
    }
    if (h.proc) {
      h.proc.kill("SIGKILL");
      h.proc = null;
    }
    h.qmp?.close();
    h.qmp = null;
    h.startedAt = 0;
    this.setState(h, "stopped");
  }

  async pause(nodeId: NodeId): Promise<void> {
    const h = this.get(nodeId);
    if (h.state !== "running") throw new Error(`нельзя поставить на паузу: состояние ${h.state}`);
    await h.qmp!.execute("stop");
    this.setState(h, "paused");
  }

  async resume(nodeId: NodeId): Promise<void> {
    const h = this.get(nodeId);
    if (h.state !== "paused") throw new Error(`нельзя снять с паузы: состояние ${h.state}`);
    await h.qmp!.execute("cont");
    this.setState(h, "running");
  }

  /** Горячее добавление интерфейса линка к запущенной VM. */
  async addNic(nodeId: NodeId, plan: NicPlan): Promise<void> {
    const h = this.get(nodeId);
    if (h.state !== "running") throw new Error(`VM ${nodeId} не запущена — линк применится при старте`);
    if (h.nics.some((n) => n.linkId === plan.linkId)) return;
    if (!h.qmp) throw new Error(`VM ${nodeId}: нет QMP-соединения`);
    const netdevArgs: Record<string, unknown> =
      plan.role === "listen"
        ? { type: "socket", id: plan.netId, listen: `:${plan.port}` }
        : { type: "socket", id: plan.netId, connect: `127.0.0.1:${plan.port}` };
    await h.qmp.execute("netdev_add", netdevArgs);
    await h.qmp.execute("device_add", {
      driver: "virtio-net-pci",
      netdev: plan.netId,
      id: plan.devId,
    });
    h.nics.push({ linkId: plan.linkId, netId: plan.netId, devId: plan.devId, port: plan.port, role: plan.role });
  }

  /** Линк в CLI-планах на будущий старт (VM ещё не запущена). */
  attachPlanned(nodeId: NodeId, plan: NicPlan): void {
    const h = this.get(nodeId);
    if (!h.nics.some((n) => n.linkId === plan.linkId)) {
      h.nics.push({ linkId: plan.linkId, netId: plan.netId, devId: plan.devId, port: plan.port, role: plan.role });
    }
  }

  /** Планы для старта: все записанные NIC узла как CLI-аргументы. */
  nicPlansFor(nodeId: NodeId): NicPlan[] {
    const h = this.get(nodeId);
    return h.nics.map((n) => ({ linkId: n.linkId, netId: n.netId, devId: n.devId, port: n.port, role: n.role }));
  }

  async removeNic(nodeId: NodeId, linkId: LinkId): Promise<void> {
    const h = this.get(nodeId);
    const nic = h.nics.find((n) => n.linkId === linkId);
    if (!nic) return;
    if (h.state === "running" && h.qmp) {
      try {
        await h.qmp.execute("device_del", { id: nic.devId });
        await new Promise((r) => setTimeout(r, 300)); // ждём DEVICE_DELETED (упрощённо)
        await h.qmp.execute("netdev_del", { id: nic.netId });
      } catch {
        // VM могла уже умереть — просто чистим запись
      }
    }
    h.nics = h.nics.filter((n) => n.linkId !== linkId);
  }

  async setLinkUp(nodeId: NodeId, linkId: LinkId, up: boolean): Promise<void> {
    const h = this.get(nodeId);
    const nic = h.nics.find((n) => n.linkId === linkId);
    if (!nic) throw new Error(`у узла ${nodeId} нет интерфейса линка ${linkId}`);
    if (h.state !== "running" || !h.qmp) return; // применится при старте (сокет сам установится)
    await h.qmp.execute("set_link", { name: nic.devId, up });
  }

  async delete(nodeId: NodeId): Promise<void> {
    const h = this.get(nodeId);
    if (h.state === "running" || h.state === "paused") await this.stop(nodeId);
    this.qmpPorts.free(h.qmpPort);
    this.consolePorts.free(h.consolePort);
    this.vms.delete(nodeId);
  }

  uptimeSec(h: VmHandle): number {
    return h.startedAt > 0 ? Math.floor((Date.now() - h.startedAt) / 1000) : 0;
  }

  private setState(h: VmHandle, state: VmState): void {
    h.state = state;
    this.emit({ type: "vm.status", nodeId: h.nodeId, state, uptimeSec: this.uptimeSec(h) });
  }
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
