// packages/client-ui/src/components/AttackPanel.tsx
// Панель атак: пресеты библиотеки, выбор атакера/цели, журнал прогресса.

import { useState } from "react";
import type { NodeId } from "@net-sim/contracts";
import { store, useUi } from "../store";
import { call } from "../transport";
import { ATTACK_PRESETS, IMPLEMENTED_ATTACKS } from "../attackPresets";

export function AttackPanel() {
  const ui = useUi();
  const [attacker, setAttacker] = useState<NodeId>("");
  const [target, setTarget] = useState<NodeId>("");

  const runningNodes = ui.topology.nodes.filter((n) => n.state === "running");
  const attackers = runningNodes.filter(
    (n) => ui.templates.find((t) => t.id === n.templateId)?.type === "attacker",
  );
  const attackerChoices = attackers.length > 0 ? attackers : runningNodes;

  const runAttack = (attackId: string) =>
    store.run("attack.run", async () => {
      if (!attacker || !target) throw new Error("выбери атакера и цель (обе VM должны быть running)");
      await call({ type: "attack.run", attackId, attackerNodeId: attacker, targetNodeId: target });
    });

  return (
    <>
      <h3>Библиотека атак</h3>
      <label className="kv" style={{ display: "grid" }}>
        <dt>атакер</dt>
        <dd>
          <select value={attacker} onChange={(e) => setAttacker(e.target.value)} style={{ width: "100%" }}>
            <option value="">— выбрать —</option>
            {attackerChoices.map((n) => (
              <option key={n.id} value={n.id}>
                {n.label}
              </option>
            ))}
          </select>
        </dd>
        <dt>цель</dt>
        <dd>
          <select value={target} onChange={(e) => setTarget(e.target.value)} style={{ width: "100%" }}>
            <option value="">— выбрать —</option>
            {runningNodes
              .filter((n) => n.id !== attacker)
              .map((n) => (
                <option key={n.id} value={n.id}>
                  {n.label}
                </option>
              ))}
          </select>
        </dd>
      </label>
      <div className="attack-list">
        {ATTACK_PRESETS.map((p) => {
          const impl = IMPLEMENTED_ATTACKS.has(p.id);
          return (
            <div key={p.id} className="attack-item">
              <b>{p.name}</b>
              {!impl ? <span className="badge">следующий спринт</span> : null}
              <p>{p.description}</p>
              <button
                disabled={!ui.connected || !impl || !attacker || !target}
                onClick={() => void runAttack(p.id)}
                title={impl ? `~${p.estimatedSec}с, авто-стоп` : "реализация — следующий спринт"}
              >
                Запустить (~{p.estimatedSec}с)
              </button>
            </div>
          );
        })}
      </div>
      <h3>Журнал</h3>
      <div className="attack-log">
        {ui.attackLog.length === 0 ? "пока пусто" : ui.attackLog.join("\n")}
      </div>
    </>
  );
}
