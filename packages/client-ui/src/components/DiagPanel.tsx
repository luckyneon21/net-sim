// packages/client-ui/src/components/DiagPanel.tsx
// AI-tutor: запуск проверок diagnostic.run и показ результата с выводом консоли.

import { useState } from "react";
import type { DiagnosticCheck, NodeId } from "@net-sim/contracts";
import { store, useUi } from "../store";
import { call } from "../transport";

const CHECKS: Array<{ id: DiagnosticCheck; label: string; needsTarget: boolean }> = [
  { id: "interfaces", label: "Интерфейсы", needsTarget: false },
  { id: "routes", label: "Маршруты", needsTarget: false },
  { id: "connectivity", label: "Связность (ping)", needsTarget: true },
  { id: "attack-success", label: "Атака прошла?", needsTarget: false },
  { id: "defense-active", label: "Защита активна?", needsTarget: false },
];

export function DiagPanel() {
  const ui = useUi();
  const selNode = ui.selected?.kind === "node" ? ui.selected.id : "";
  const [nodeId, setNodeId] = useState<NodeId>(selNode);
  const [targetId, setTargetId] = useState<NodeId>("");
  const effectiveNode = nodeId || selNode;
  const result = effectiveNode ? ui.diagResults[effectiveNode] : undefined;
  const nodes = ui.topology.nodes;

  const run = (check: DiagnosticCheck, needsTarget: boolean) =>
    store.run("diagnostic.run", async () => {
      if (!effectiveNode) throw new Error("выбери узел для диагностики");
      if (needsTarget && !targetId) throw new Error("для проверки связности нужна цель");
      await call({
        type: "diagnostic.run",
        nodeId: effectiveNode,
        check,
        ...(needsTarget ? { targetNodeId: targetId } : {}),
      });
      // результат придёт событием diagnostic.result — store сам обновится
    });

  return (
    <>
      <h3>Диагностика</h3>
      <label className="kv" style={{ display: "grid" }}>
        <dt>узел</dt>
        <dd>
          <select
            value={effectiveNode}
            onChange={(e) => setNodeId(e.target.value)}
            style={{ width: "100%" }}
          >
            <option value="">— выбрать —</option>
            {nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.label} ({n.state})
              </option>
            ))}
          </select>
        </dd>
        <dt>цель (ping)</dt>
        <dd>
          <select value={targetId} onChange={(e) => setTargetId(e.target.value)} style={{ width: "100%" }}>
            <option value="">— выбрать —</option>
            {nodes
              .filter((n) => n.id !== effectiveNode)
              .map((n) => (
                <option key={n.id} value={n.id}>
                  {n.label}
                </option>
              ))}
          </select>
        </dd>
      </label>
      <div className="btn-row">
        {CHECKS.map((c) => (
          <button key={c.id} disabled={!ui.connected || !effectiveNode} onClick={() => void run(c.id, c.needsTarget)}>
            {c.label}
          </button>
        ))}
      </div>
      {result ? (
        <div className={result.passed ? "diag-result passed" : "diag-result failed"}>
          <b>
            {result.passed ? "✔" : "✘"} {result.summary}
          </b>
          {result.steps.map((s, i) => (
            <div key={i} className="diag-step">
              <span className={s.passed ? "mark ok" : "mark bad"}>{s.passed ? "✔" : "✘"}</span>
              <div>
                <div>
                  <b>{s.name}</b> — {s.detail}
                </div>
                {s.consoleOutput ? (
                  <details>
                    <summary>вывод консоли</summary>
                    <pre>{s.consoleOutput}</pre>
                  </details>
                ) : null}
              </div>
            </div>
          ))}
          {result.hint ? <div className="diag-hint">подсказка: {result.hint}</div> : null}
        </div>
      ) : (
        <p className="panel-empty">Запусти проверку — результат появится здесь, с реальным выводом команд из VM.</p>
      )}
    </>
  );
}
