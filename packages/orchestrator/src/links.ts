// packages/orchestrator/src/links.ts
import type { Link, LinkEnd, LinkId, OrchestratorEvent } from "@net-sim/contracts";
import { VmManager, type NicPlan } from "./vm";
import { BuiltinSwitchManager } from "./builtinSwitch";
import { PortAllocator } from "./ports";

// Виртуальные линки: пара socket-netdev между двумя QEMU-процессами.
// Сторона "a" слушает (listen), сторона "b" подключается (connect).
// Если обе VM запущены — линк применяется горячим netdev_add/device_add.
// Если нет — записывается в план и подставится в CLI при старте VM.
// Сторона может быть встроенным свитчом (BuiltinSwitchManager) — тогда
// endpoint линка создаётся внутри orchestrator (UDP-сокет).
export class LinkManager {
  private links = new Map<LinkId, Link>();
  private seq = 1;

  constructor(
    private vms: VmManager,
    private ports: PortAllocator,
    private emit: (ev: OrchestratorEvent) => void,
    private builtin: BuiltinSwitchManager,
  ) {}

  list(): Link[] {
    return [...this.links.values()];
  }

  get(linkId: LinkId): Link {
    const l = this.links.get(linkId);
    if (!l) throw new Error(`линк не найден: ${linkId}`);
    return l;
  }

  private makePlans(link: Link, port: number): { planA: NicPlan; planB: NicPlan } {
    const id = link.id;
    return {
      planA: { linkId: id, netId: `net-${id}`, devId: `nic-${id}`, port, role: "listen" },
      planB: { linkId: id, netId: `net-${id}`, devId: `nic-${id}`, port, role: "connect" },
    };
  }

  /** Восстановление линков при загрузке топологии.
   *  Порты и NIC-планы привязываются сразу (VM ещё остановлены — планы
   *  применятся CLI-аргументами при их старте, порты свитчей поднимутся
   *  сразу). Без этого восстановленные линки никогда не проводились. */
  restore(links: Link[]): void {
    this.links.clear();
    let maxSeq = 0;
    for (const l of links) {
      this.links.set(l.id, l);
      const seq = /^link-(\d+)$/.exec(l.id)?.[1];
      if (seq) maxSeq = Math.max(maxSeq, Number(seq));
      const port = this.ports.alloc();
      const { planA, planB } = this.makePlans(l, port);
      this.attachSide(l.a, planA);
      this.attachSide(l.b, planB);
    }
    if (maxSeq >= this.seq) this.seq = maxSeq + 1;
  }

  async add(a: LinkEnd, b: LinkEnd): Promise<Link> {
    const id = `link-${this.seq++}`;
    const port = this.ports.alloc();
    const link: Link = { id, a, b, up: true, captureActive: false };
    this.links.set(id, link);

    const { planA, planB } = this.makePlans(link, port);

    await this.applySide(a, planA);
    await this.applySide(b, planB);
    this.emit({ type: "topology.event", kind: "link.changed", payload: { linkId: id, up: true } });
    return link;
  }

  private async applySide(end: LinkEnd, plan: NicPlan): Promise<void> {
    if (this.builtin.has(end.nodeId)) {
      this.builtin.attachPort(end.nodeId, plan);
      return;
    }
    if (!this.vms.has(end.nodeId)) throw new Error(`узел не найден: ${end.nodeId}`);
    const h = this.vms.get(end.nodeId);
    if (h.state === "running") {
      // ВАЖНО: listen-сторона добавляется до connect-стороны (вызовы в add() идут в этом порядке)
      await this.vms.addNic(end.nodeId, plan);
    } else {
      this.vms.attachPlanned(end.nodeId, plan); // применится CLI-аргументами при старте VM
    }
  }

  /** Плановая (синхронная) привязка при restore: VM остановлены. */
  private attachSide(end: LinkEnd, plan: NicPlan): void {
    if (this.builtin.has(end.nodeId)) {
      this.builtin.attachPort(end.nodeId, plan);
      return;
    }
    if (this.vms.has(end.nodeId)) this.vms.attachPlanned(end.nodeId, plan);
  }

  async remove(linkId: LinkId): Promise<void> {
    const link = this.get(linkId);
    for (const end of [link.a, link.b]) {
      if (this.builtin.has(end.nodeId)) {
        this.builtin.detachPort(end.nodeId, linkId);
      } else if (this.vms.has(end.nodeId)) {
        await this.vms.removeNic(end.nodeId, linkId);
      }
    }
    this.links.delete(linkId);
    this.emit({ type: "topology.event", kind: "link.changed", payload: { linkId, removed: true } });
  }

  /** QMP set_link up/down — сокет не разрывается, MAC/ARP внутри VM сохраняются.
   *  Порт встроенного свитча просто перестаёт/начинает форвардить. */
  async setUp(linkId: LinkId, up: boolean): Promise<void> {
    const link = this.get(linkId);
    for (const end of [link.a, link.b]) {
      if (this.builtin.has(end.nodeId)) {
        this.builtin.setPortUp(end.nodeId, linkId, up);
      } else if (this.vms.has(end.nodeId)) {
        await this.vms.setLinkUp(end.nodeId, linkId, up);
      }
    }
    link.up = up;
    this.emit({ type: "topology.event", kind: "link.changed", payload: { linkId, up } });
  }
}
