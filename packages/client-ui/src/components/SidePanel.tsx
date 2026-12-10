// packages/client-ui/src/components/SidePanel.tsx
// Правая панель: Свойства (узел/линк) · Атаки · Диагностика · Трек.

import { useState } from "react";
import { useUi } from "../store";
import { NodePanel } from "./NodePanel";
import { LinkPanel } from "./LinkPanel";
import { AttackPanel } from "./AttackPanel";
import { DiagPanel } from "./DiagPanel";
import { TrackPanel } from "./TrackPanel";

type Tab = "props" | "attacks" | "diag" | "track";

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "props", label: "Свойства" },
  { id: "attacks", label: "Атаки" },
  { id: "diag", label: "Диагностика" },
  { id: "track", label: "Трек" },
];

export function SidePanel() {
  const ui = useUi();
  const [tab, setTab] = useState<Tab>("props");
  return (
    <aside className="side-panel">
      <nav className="side-tabs">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? "active" : ""} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </nav>
      <div className="side-body">
        {tab === "props" ? <PropsTab /> : null}
        {tab === "attacks" ? <AttackPanel /> : null}
        {tab === "diag" ? <DiagPanel /> : null}
        {tab === "track" ? <TrackPanel /> : null}
      </div>
    </aside>
  );
}

function PropsTab() {
  const ui = useUi();
  const sel = ui.selected;
  if (!sel) return <p className="panel-empty">Выбери узел или линк на canvas. Delete — удалить выделенное.</p>;
  if (sel.kind === "node") {
    const node = ui.topology.nodes.find((n) => n.id === sel.id);
    if (!node) return <p className="panel-empty">узел удалён</p>;
    return <NodePanel node={node} />;
  }
  const link = ui.topology.links.find((l) => l.id === sel.id);
  if (!link) return <p className="panel-empty">линк удалён</p>;
  return <LinkPanel link={link} />;
}
