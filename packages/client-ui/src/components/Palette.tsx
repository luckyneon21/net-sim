// packages/client-ui/src/components/Palette.tsx
// Палитра шаблонов: клик по шаблону включает «режим размещения» —
// следующий клик по canvas создаёт узел этого типа.

import type { NodeTemplate, NodeType } from "@net-sim/contracts";
import { store, useUi } from "../store";

export const TYPE_META: Record<NodeType, { glyph: string; color: string }> = {
  router: { glyph: "R", color: "oklch(0.65 0.14 230)" },
  switch: { glyph: "S", color: "oklch(0.70 0.13 195)" },
  host: { glyph: "H", color: "oklch(0.72 0.13 145)" },
  firewall: { glyph: "F", color: "oklch(0.68 0.16 55)" },
  attacker: { glyph: "A", color: "oklch(0.66 0.19 25)" },
  victim: { glyph: "V", color: "oklch(0.75 0.13 95)" },
};

export function Palette() {
  const ui = useUi();
  return (
    <aside className="palette">
      <h3>Шаблоны</h3>
      {ui.templates.length === 0 ? (
        <p className="panel-empty">
          {ui.connected ? "шаблоны не найдены в templates/" : "нет подключения к orchestrator"}
        </p>
      ) : (
        ui.templates.map((t) => <PaletteItem key={t.id} t={t} active={ui.placeTemplate?.id === t.id} />)
      )}
    </aside>
  );
}

function PaletteItem({ t, active }: { t: NodeTemplate; active: boolean }) {
  const meta = TYPE_META[t.type];
  return (
    <button
      className={active ? "palette-item active" : "palette-item"}
      onClick={() => store.set({ placeTemplate: active ? null : t, linkMode: false, linkSource: null })}
      title={`${t.name} · ${t.ramMb}МБ · ${t.cpus} CPU · до ${t.maxInterfaces} if`}
    >
      <span className="glyph" style={{ background: meta.color }}>
        {meta.glyph}
      </span>
      <span className="meta">
        <b>{t.name}</b>
        <span>
          {t.type} · {t.ramMb}МБ
        </span>
      </span>
    </button>
  );
}
