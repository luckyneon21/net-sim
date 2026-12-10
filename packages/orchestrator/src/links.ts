// packages/orchestrator/src/links.ts
import type { Link, LinkEnd, LinkId, OrchestratorEvent } from "@net-sim/contracts";
import { VmManager, type NicPlan } from "./vm";
import { PortAllocator } from "./ports";

// Виртуальные линки: пара socket-netdev между двумя QEMU-процессами.
// Сторона "a" слушает (listen), сторона "b" подключается (connect).
// Если обе VM запущены — линк применяется горячим netdev_add/device_add.
// Если нет — записывается в план и подставится в CLI при старте VM.
export class LinkManager {
  private links = new Map<LinkId, Link>();
  private seq = 1;

  constructor(
    private vms: VmManager,
    private ports: PortAllocator,
    private emit: (ev: OrchestratorEvent) => void,
  ) {}

  list(): Link[] {
    return [...this.links.values()];
  }

  get(linkId: LinkId): Link {
    const l = this.links.get(linkId);
    if (!l) throw new Error(`линк не найден: ${linkId}`);
    return l;
  }

  /** Восстановление линков при загрузке топологии (без применения). */
  restore(links: Link[]): void {
    this.links.clear();
    for (const l of links) this.links.set(l.id, l);
  }

  async add(a: LinkEnd, b: LinkEnd): Promise<Link> {
    const id = `link-${this.seq++}`;
    const port = this.ports.alloc();
    const link: Link = { id, a, b, up: true, captureActive: false };
    this.links.set(id, link);

    const planA: NicPlan = { linkId: id, netId: `net-${id}`, devId: `nic-${id}`, port, role: "listen" };
    const planB: NicPlan = { linkId: id, netId: `net-${id}`, devId: `nic-${id}`, port, role: "connect" };

    await this.applySide(a.nodeId, planA);
    await this.applySide(b.nodeId, planB);
    this.emit({ type: "topology.event", kind: "link.changed", payload: { linkId: id, up: true } });
    return link;
  }

  private async applySide(nodeId: string, plan: NicPlan): Promise<void> {
    if (!this.vms.has(nodeId)) throw new Error(`узел не найден: ${nodeId}`);
    const h = this.vms.get(nodeId);
    if (h.state === "running") {
      // ВАЖНО: listen-сторона добавляется до connect-стороны (вызовы в add() идут в этом порядке)
      await this.vms.addNic(nodeId, plan);
    } else {
      this.vms.attachPlanned(nodeId, plan); // применится CLI-аргументами при старте VM
    }
  }

  async remove(linkId: LinkId): Promise<void> {
    const link = this.get(linkId);
    for (const end of [link.a, link.b]) {
      if (this.vms.has(end.nodeId)) await this.vms.removeNic(end.nodeId, linkId);
    }
    this.links.delete(linkId);
    this.emit({ type: "topology.event", kind: "link.changed", payload: { linkId, removed: true } });
  }

  /** QMP set_link up/down — сокет не разрывается, MAC/ARP внутри VM сохраняются. */
  async setUp(linkId: LinkId, up: boolean): Promise<void> {
    const link = this.get(linkId);
    await this.vms.setLinkUp(link.a.nodeId, linkId, up);
    await this.vms.setLinkUp(link.b.nodeId, linkId, up);
    link.up = up;
    this.emit({ type: "topology.event", kind: "link.changed", payload: { linkId, up } });
  }
}
