// packages/client-ui/src/components/LinkPanel.tsx
import type { Link } from "@net-sim/contracts";
import { store, useUi } from "../store";
import { call } from "../transport";

export function LinkPanel({ link }: { link: Link }) {
  const ui = useUi();
  const captureId = ui.captures[link.id];
  const capturing = link.captureActive || Boolean(captureId);

  const toggleUp = () =>
    store.run("link.setUp", async () => {
      await call({ type: "link.setUp", linkId: link.id, up: !link.up });
      await store.refreshTopology();
    });

  const toggleCapture = () =>
    store.run("capture", async () => {
      if (captureId) {
        const r = await call<{ path: string }>({ type: "capture.stop", captureId });
        const caps = { ...store.get().captures };
        delete caps[link.id];
        store.set({ captures: caps });
        store.status(`pcap сохранён: ${r.path}`);
      } else {
        const r = await call<{ captureId: string }>({ type: "capture.start", linkId: link.id });
        store.set({ captures: { ...store.get().captures, [link.id]: r.captureId } });
      }
      await store.refreshTopology();
    });

  const remove = () =>
    store.run("link.remove", async () => {
      await call({ type: "link.remove", linkId: link.id });
      store.set({
        selected: null,
        topology: { ...store.get().topology, links: store.get().topology.links.filter((l) => l.id !== link.id) },
      });
    });

  return (
    <>
      <h3>Линк {link.id}</h3>
      <dl className="kv">
        <dt>стороны</dt>
        <dd>
          {link.a.nodeId} ⇄ {link.b.nodeId}
        </dd>
        <dt>состояние</dt>
        <dd>{link.up ? "up" : "down (set_link)"}</dd>
        <dt>capture</dt>
        <dd>{capturing ? "идёт запись (filter-dump)" : "выключен"}</dd>
      </dl>
      <div className="btn-row">
        <button disabled={!ui.connected} onClick={() => void toggleUp()}>
          {link.up ? "Отключить (down)" : "Включить (up)"}
        </button>
        <button disabled={!ui.connected} onClick={() => void toggleCapture()}>
          {captureId ? "Стоп capture" : "Запись pcap"}
        </button>
        <button className="danger" disabled={!ui.connected} onClick={() => void remove()}>
          Удалить линк
        </button>
      </div>
      <p className="panel-empty" style={{ padding: 0 }}>
        Capture пишется со стороны {link.a.nodeId} через QEMU filter-dump. Готовый .pcap открывается в Wireshark.
      </p>
    </>
  );
}
