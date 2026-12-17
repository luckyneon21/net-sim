// packages/orchestrator/src/builtinSwitch.ts
import dgram from "node:dgram";
import type { LinkId, NodeId, OrchestratorEvent } from "@net-sim/contracts";
import type { NicPlan } from "./vm";

// Встроенный L2-свитч (аналог ethernet switch в GNS3): узел топологии без
// образа и QEMU. Порты — UDP-сокеты, совместимые с QEMU socket-netdev:
// датаграмма = один сырой Ethernet-фрейм.
//
// Форвардинг — learning switch: src MAC запоминается за портом, dst MAC
// идёт в известный порт, иначе (unknown unicast / broadcast / multicast)
// фрейм флудится во все порты, кроме входного. Таблица чистится при
// удалении линка (чтобы MAC не «залипал» на удалённый порт).
//
// Асимметрия QEMU socket-netdev: listen-сторона QEMU узнаёт адрес пира
// только из ВХОДЯЩЕГО пакета — до этого исходящие кадры отбрасывает.
// Поэтому, когда VM-сторона линка в роли listen (мы — connect), после
// подключения порта шлём безобидный probe-фрейм (broadcast, ethertype
// 0x9000 «configuration test»), чтобы VM-сторона узнала наш адрес.

interface SwitchPort {
  linkId: LinkId;
  role: "listen" | "connect";
  sock: dgram.Socket;
  peer: { address: string; port: number } | null;
  up: boolean;
}

interface SwitchInstance {
  nodeId: NodeId;
  label: string;
  ports: Map<LinkId, SwitchPort>;
  table: Map<string, LinkId>; // dst MAC -> linkId порта
  startedAt: number;
}

const macAt = (frame: Buffer, off: number): string =>
  frame.subarray(off, off + 6).toString("hex").replace(/(..)(?=.)/g, "$1:");

const isFlooded = (macHex: string): boolean =>
  macHex === "ff:ff:ff:ff:ff:ff" || (parseInt(macHex.slice(0, 2), 16) & 1) === 1;

function probeFrame(): Buffer {
  const f = Buffer.alloc(60);
  f.fill(0xff, 0, 6); // dst broadcast
  f.fill(0x02, 6, 12); // src locally-administered 02:02:02:02:02:02
  f.writeUInt16BE(0x9000, 12); // ethertype: loopback/configuration test
  return f;
}

export class BuiltinSwitchManager {
  private switches = new Map<NodeId, SwitchInstance>();

  constructor(private emit: (ev: OrchestratorEvent) => void) {}

  has(nodeId: NodeId): boolean {
    return this.switches.has(nodeId);
  }

  create(nodeId: NodeId, label: string): void {
    if (this.switches.has(nodeId)) throw new Error(`узел уже существует: ${nodeId}`);
    this.switches.set(nodeId, {
      nodeId,
      label,
      ports: new Map(),
      table: new Map(),
      startedAt: Date.now(),
    });
    this.emit({ type: "vm.status", nodeId, state: "running", uptimeSec: 0 });
  }

  uptimeSec(nodeId: NodeId): number {
    const s = this.switches.get(nodeId);
    return s && s.startedAt > 0 ? Math.floor((Date.now() - s.startedAt) / 1000) : 0;
  }

  private get(nodeId: NodeId): SwitchInstance {
    const s = this.switches.get(nodeId);
    if (!s) throw new Error(`встроенный свитч не найден: ${nodeId}`);
    return s;
  }

  /** Подключить порт к линку (вызывается LinkManager при add/restore). */
  attachPort(nodeId: NodeId, plan: NicPlan): void {
    const sw = this.get(nodeId);
    if (sw.ports.has(plan.linkId)) return;
    const sock = dgram.createSocket("udp4");
    const port: SwitchPort = {
      linkId: plan.linkId,
      role: plan.role,
      sock,
      // connect-роль: пир известен сразу (VM-сторона слушает plan.port)
      peer: plan.role === "connect" ? { address: "127.0.0.1", port: plan.port } : null,
      up: true,
    };
    sock.on("message", (msg, rinfo) => this.onFrame(sw, port, msg, rinfo));
    sock.on("error", () => { /* UDP-ошибки (ICMP unreachable) игнорируем */ });
    // listen-роль: мы слушаем порт линка, пир появится из первого пакета
    sock.bind(plan.role === "listen" ? plan.port : 0);
    sw.ports.set(plan.linkId, port);
    if (plan.role === "connect") this.probe(port);
  }

  detachPort(nodeId: NodeId, linkId: LinkId): void {
    const sw = this.switches.get(nodeId);
    if (!sw) return;
    const port = sw.ports.get(linkId);
    if (port) {
      try { port.sock.close(); } catch { /* уже закрыт */ }
      sw.ports.delete(linkId);
    }
    // чистим MAC-записи, указывавшие на удалённый порт
    for (const [mac, lid] of sw.table) if (lid === linkId) sw.table.delete(mac);
  }

  setPortUp(nodeId: NodeId, linkId: LinkId, up: boolean): void {
    const port = this.switches.get(nodeId)?.ports.get(linkId);
    if (!port) return;
    port.up = up;
    if (up && port.role === "connect") this.probe(port);
  }

  destroy(nodeId: NodeId): void {
    const sw = this.switches.get(nodeId);
    if (!sw) return;
    for (const linkId of [...sw.ports.keys()]) this.detachPort(nodeId, linkId);
    this.switches.delete(nodeId);
  }

  destroyAll(): void {
    for (const nodeId of [...this.switches.keys()]) this.destroy(nodeId);
  }

  private probe(port: SwitchPort): void {
    if (port.peer) {
      port.sock.send(probeFrame(), port.peer.port, port.peer.address, () => {});
    }
  }

  private onFrame(
    sw: SwitchInstance,
    ingress: SwitchPort,
    frame: Buffer,
    rinfo: dgram.RemoteInfo,
  ): void {
    if (!ingress.up || frame.length < 14) return;
    // listen-роль: запоминаем, откуда пришёл пир (QEMU connect-сторона)
    if (!ingress.peer) ingress.peer = { address: rinfo.address, port: rinfo.port };
    // learning: src MAC за входным портом
    const src = macAt(frame, 6);
    sw.table.set(src, ingress.linkId);
    // forward
    const dst = macAt(frame, 0);
    const known = sw.table.get(dst);
    for (const port of sw.ports.values()) {
      if (port === ingress || !port.up || !port.peer) continue;
      if (isFlooded(dst) || !known || known === port.linkId) {
        port.sock.send(frame, port.peer.port, port.peer.address, () => {});
      }
    }
  }
}
