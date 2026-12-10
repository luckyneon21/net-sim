// packages/client-ui/src/components/NodePanel.tsx
import type { NodeInstance } from "@net-sim/contracts";
import { store, useUi } from "../store";
import { call } from "../transport";

export function NodePanel({ node }: { node: NodeInstance }) {
  const ui = useUi();
  const t = ui.templates.find((x) => x.id === node.templateId);
  const running = node.state === "running";
  const stopped = node.state === "stopped" || node.state === "crashed";
  const paused = node.state === "paused";

  const act = (what: string, req: Parameters<typeof call>[0]) =>
    store.run(what, async () => {
      await call(req);
    });

  return (
    <>
      <h3>Узел {node.label}</h3>
      <dl className="kv">
        <dt>id</dt>
        <dd>{node.id}</dd>
        <dt>шаблон</dt>
        <dd>{t ? `${t.name} (${t.type})` : node.templateId}</dd>
        <dt>состояние</dt>
        <dd>
          {node.state}
          {node.uptimeSec > 0 ? ` · up ${Math.floor(node.uptimeSec / 60)}м ${node.uptimeSec % 60}с` : ""}
        </dd>
        <dt>ресурсы</dt>
        <dd>{t ? `${t.ramMb} МБ · ${t.cpus} CPU · ≤${t.maxInterfaces} if` : "—"}</dd>
        {t?.defaultCreds ? (
          <>
            <dt>креды</dt>
            <dd>
              {t.defaultCreds.user} / {t.defaultCreds.pass}
            </dd>
          </>
        ) : null}
      </dl>
      <div className="btn-row">
        <button
          className="primary"
          disabled={!ui.connected || !stopped}
          onClick={() => void act("vm.start", { type: "vm.start", nodeId: node.id })}
        >
          Старт
        </button>
        <button disabled={!ui.connected || !running} onClick={() => void act("vm.pause", { type: "vm.pause", nodeId: node.id })}>
          Пауза
        </button>
        <button disabled={!ui.connected || !paused} onClick={() => void act("vm.resume", { type: "vm.resume", nodeId: node.id })}>
          Продолжить
        </button>
        <button disabled={!ui.connected || stopped} onClick={() => void act("vm.stop", { type: "vm.stop", nodeId: node.id })}>
          Стоп
        </button>
        <button
          className="danger"
          disabled={!ui.connected}
          onClick={() =>
            void store.run("vm.delete", async () => {
              await call({ type: "vm.delete", nodeId: node.id });
              store.set({
                selected: null,
                topology: {
                  ...store.get().topology,
                  nodes: store.get().topology.nodes.filter((n) => n.id !== node.id),
                },
              });
            })
          }
        >
          Удалить
        </button>
      </div>
      <p className="panel-empty" style={{ padding: 0 }}>
        Консоль — внизу (двойной клик по узлу тоже открывает вкладку). Линк: кнопка «Добавить линк» в тулбаре.
      </p>
    </>
  );
}
