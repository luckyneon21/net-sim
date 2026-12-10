// packages/client-ui/src/components/ConsolePane.tsx
// Нижняя панель консолей: вкладка на узел, xterm.js поверх console.input /
// console.data. Терминалы живут, пока узел существует (скрытие вкладок —
// через display:none, чтобы не терять буфер и подписку).

import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import type { NodeId } from "@net-sim/contracts";
import { store, subscribeConsole, useUi } from "../store";
import { call } from "../transport";

export function ConsolePane() {
  const ui = useUi();
  const [active, setActive] = useState<NodeId | null>(null);
  const nodes = ui.topology.nodes;
  const effective = active && nodes.some((n) => n.id === active) ? active : (nodes[0]?.id ?? null);

  if (nodes.length === 0) {
    return (
      <section className="console-pane">
        <div className="console-empty">Создай узел из палитры слева — здесь появится его serial-консоль.</div>
      </section>
    );
  }

  return (
    <section className="console-pane">
      <div className="console-tabs" role="tablist">
        {nodes.map((n) => (
          <button
            key={n.id}
            role="tab"
            aria-selected={effective === n.id}
            className={effective === n.id ? "active" : ""}
            onClick={() => setActive(n.id)}
          >
            {n.label}
          </button>
        ))}
      </div>
      <div className="console-body">
        {nodes.map((n) => (
          <TerminalHost key={n.id} nodeId={n.id} visible={effective === n.id} />
        ))}
      </div>
    </section>
  );
}

function TerminalHost({ nodeId, visible }: { nodeId: NodeId; visible: boolean }) {
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const term = new Terminal({
      cols: 120,
      rows: 12,
      fontSize: 12,
      fontFamily: "ui-monospace, 'Cascadia Mono', Consolas, monospace",
      theme: { background: "#14161c" },
      convertEol: false,
    });
    term.open(host);
    term.write(`\x1b[2m[${nodeId}] serial-консоль. VM не запущена — ввод уйдёт в пустоту.\x1b[0m\r\n`);

    const offData = subscribeConsole(nodeId, (d) => term.write(d));
    const offInput = term.onData((d) => {
      void call({ type: "console.input", nodeId, data: d }).catch((e: unknown) => {
        store.error(e instanceof Error ? e.message : String(e));
      });
    });

    return () => {
      offData();
      offInput.dispose();
      term.dispose();
    };
  }, [nodeId]);

  return <div ref={hostRef} style={{ height: "100%", display: visible ? "block" : "none" }} />;
}
