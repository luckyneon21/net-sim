// packages/orchestrator/src/capture.ts
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { CaptureId, LinkId, OrchestratorEvent } from "@net-sim/contracts";
import { VmManager } from "./vm";
import { LinkManager } from "./links";

// Packet capture: QEMU filter-dump на netdev линка (сторона "a").
// capture.start -> object-add filter-dump; capture.stop -> object-del + capture.ready.
export class CaptureManager {
  private captures = new Map<CaptureId, { linkId: LinkId; nodeId: string; path: string }>();
  private seq = 1;

  constructor(
    private dir: string,
    private vms: VmManager,
    private links: LinkManager,
    private emit: (ev: OrchestratorEvent) => void,
  ) {
    mkdirSync(dir, { recursive: true });
  }

  /** Сторона линка с запущенной VM (вторая может быть встроенным свитчем). */
  private vmSide(linkId: LinkId) {
    const link = this.links.get(linkId);
    for (const end of [link.a, link.b]) {
      if (!this.vms.has(end.nodeId)) continue;
      const h = this.vms.get(end.nodeId);
      if (h.state === "running" && h.qmp && h.nics.some((n) => n.linkId === linkId)) {
        return { link, h };
      }
    }
    throw new Error(`на линке ${linkId} нет запущенной VM — capture невозможен`);
  }

  async start(linkId: LinkId): Promise<{ captureId: CaptureId }> {
    const { link, h } = this.vmSide(linkId);
    const nic = h.nics.find((n) => n.linkId === linkId)!;

    const captureId = `cap-${this.seq++}`;
    const path = join(this.dir, `${captureId}.pcap`);
    await h.qmp!.execute("object-add", {
      "qom-type": "filter-dump",
      id: captureId,
      props: { netdev: nic.netId, file: path },
    });
    this.captures.set(captureId, { linkId, nodeId: h.nodeId, path });
    link.captureActive = true;
    return { captureId };
  }

  async stop(captureId: CaptureId): Promise<{ path: string }> {
    const cap = this.captures.get(captureId);
    if (!cap) throw new Error(`capture не найден: ${captureId}`);
    const link = this.links.get(cap.linkId);
    const h = this.vms.has(cap.nodeId) ? this.vms.get(cap.nodeId) : null;
    if (h?.qmp) {
      try {
        await h.qmp.execute("object-del", { id: captureId });
      } catch {
        // объект мог исчезнуть вместе с VM
      }
    }
    this.captures.delete(captureId);
    link.captureActive = false;
    this.emit({ type: "capture.ready", captureId, path: cap.path });
    return { path: cap.path };
  }
}
