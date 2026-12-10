// packages/client-ui/src/components/TopBar.tsx
import { useState } from "react";
import { store, useUi } from "../store";
import { call } from "../transport";
import type { Topology } from "@net-sim/contracts";

export function TopBar() {
  const ui = useUi();
  const [name, setName] = useState(ui.topology.name);

  const save = () =>
    store.run("topology.save", async () => {
      await call({ type: "topology.save", name: name.trim() || "untitled" });
    });

  const load = () =>
    store.run("topology.load", async () => {
      await call({ type: "topology.load", name: name.trim() || "untitled" });
      const top = await call<Topology>({ type: "topology.get" });
      store.set({ topology: top });
      setName(top.name);
    });

  return (
    <header className="topbar">
      <span className="brand">
        net<em>-sim</em>
      </span>
      <span className="sep" />
      <input
        className="topo-name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="имя топологии"
        aria-label="имя топологии"
      />
      <button onClick={() => void save()} disabled={!ui.connected}>
        Сохранить
      </button>
      <button onClick={() => void load()} disabled={!ui.connected}>
        Загрузить
      </button>
      <span className="sep" />
      <button
        className={ui.linkMode ? "active" : ""}
        onClick={() => store.set({ linkMode: !ui.linkMode, linkSource: null, placeTemplate: null })}
        title="Режим линковки: кликни два узла на canvas"
      >
        {ui.linkMode ? (ui.linkSource ? "Линк: выбери второй узел…" : "Линк: выбери первый узел…") : "Добавить линк"}
      </button>
      <span className="spacer" />
      {ui.errLine ? (
        <span className="hint" style={{ color: "var(--err)" }}>
          {ui.errLine}
        </span>
      ) : null}
      <span className="hint">
        узлов: {ui.topology.nodes.length} · линков: {ui.topology.links.length}
      </span>
    </header>
  );
}
