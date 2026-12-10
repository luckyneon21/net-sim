// packages/client-ui/src/components/CanvasView.tsx
// SVG-canvas топологии: узлы (drag), линки, режимы размещения и линковки.
// Позиции узлов хранятся в UI-сессии; persist позиций — через topology.save
// (orchestrator сохраняет координаты, полученные при vm.create).

import { useCallback, useEffect, useRef } from "react";
import type { Link, NodeId, NodeInstance, VmState } from "@net-sim/contracts";
import { store, useUi } from "../store";
import { call } from "../transport";
import { TYPE_META } from "./Palette";

const NODE_W = 96;
const NODE_H = 56;

const STATE_COLOR: Record<VmState, string> = {
  stopped: "oklch(0.55 0.02 250)",
  starting: "oklch(0.78 0.15 85)",
  running: "oklch(0.72 0.16 155)",
  paused: "oklch(0.75 0.13 95)",
  stopping: "oklch(0.78 0.15 85)",
  crashed: "oklch(0.66 0.19 25)",
};

export function CanvasView() {
  const ui = useUi();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<{ nodeId: NodeId; dx: number; dy: number; moved: boolean } | null>(null);

  // Delete: удалить выделенный узел/линк
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      const sel = store.get().selected;
      if (!sel) return;
      if (sel.kind === "node") {
        void store.run("vm.delete", async () => {
          await call({ type: "vm.delete", nodeId: sel.id });
          store.set({
            selected: null,
            topology: { ...store.get().topology, nodes: store.get().topology.nodes.filter((n) => n.id !== sel.id) },
          });
        });
      } else {
        void store.run("link.remove", async () => {
          await call({ type: "link.remove", linkId: sel.id });
          store.set({
            selected: null,
            topology: { ...store.get().topology, links: store.get().topology.links.filter((l) => l.id !== sel.id) },
          });
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const toSvgPoint = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const p = pt.matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
  }, []);

  const onCanvasClick = (e: React.MouseEvent) => {
    if (e.target !== svgRef.current && (e.target as Element).tagName !== "svg") return;
    const t = store.get().placeTemplate;
    if (t) {
      const p = toSvgPoint(e.clientX, e.clientY);
      void store.run("vm.create", async () => {
        const r = await call<{ nodeId: NodeId }>({
          type: "vm.create",
          templateId: t.id,
          label: `${t.name}-${store.get().topology.nodes.length + 1}`,
          x: Math.round(p.x - NODE_W / 2),
          y: Math.round(p.y - NODE_H / 2),
        });
        await store.refreshTopology();
        store.set({ selected: { kind: "node", id: r.nodeId } });
      });
      return;
    }
    store.set({ selected: null });
  };

  const onNodeClick = (e: React.MouseEvent, node: NodeInstance) => {
    e.stopPropagation();
    if (dragRef.current?.moved) return; // это был drag, а не клик
    const s = store.get();
    if (s.linkMode) {
      if (!s.linkSource) {
        store.set({ linkSource: node.id });
        return;
      }
      if (s.linkSource === node.id) {
        store.set({ linkSource: null });
        return;
      }
      const a = s.linkSource;
      void store.run("link.add", async () => {
        await call({ type: "link.add", a: { nodeId: a, iface: 0 }, b: { nodeId: node.id, iface: 0 } });
        await store.refreshTopology();
        store.set({ linkSource: null });
      });
      return;
    }
    store.set({ selected: { kind: "node", id: node.id }, placeTemplate: null });
  };

  const onNodePointerDown = (e: React.PointerEvent, node: NodeInstance) => {
    if (store.get().linkMode || store.get().placeTemplate) return;
    const p = toSvgPoint(e.clientX, e.clientY);
    dragRef.current = { nodeId: node.id, dx: p.x - node.x, dy: p.y - node.y, moved: false };
    (e.target as Element).setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const p = toSvgPoint(e.clientX, e.clientY);
    const nx = Math.round(p.x - d.dx);
    const ny = Math.round(p.y - d.dy);
    const node = store.get().topology.nodes.find((n) => n.id === d.nodeId);
    if (!node) return;
    if (!d.moved && Math.abs(nx - node.x) < 3 && Math.abs(ny - node.y) < 3) return;
    d.moved = true;
    const nodes = store.get().topology.nodes.map((n) => (n.id === d.nodeId ? { ...n, x: nx, y: ny } : n));
    store.set({ topology: { ...store.get().topology, nodes } });
  };

  const onPointerUp = () => {
    // сбрасываем moved чуть позже — чтобы click после drag не сработал
    const d = dragRef.current;
    dragRef.current = null;
    if (d?.moved) {
      dragRef.current = { ...d };
      setTimeout(() => {
        dragRef.current = null;
      }, 0);
    }
  };

  const nodeById = (id: NodeId): NodeInstance | undefined => ui.topology.nodes.find((n) => n.id === id);

  return (
    <svg
      ref={svgRef}
      className={ui.linkMode ? "canvas-svg mode-link" : "canvas-svg"}
      onClick={onCanvasClick}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      role="application"
      aria-label="canvas топологии"
    >
      {ui.topology.links.map((l) => (
        <LinkView
          key={l.id}
          link={l}
          a={nodeById(l.a.nodeId)}
          b={nodeById(l.b.nodeId)}
          selected={ui.selected?.kind === "link" && ui.selected.id === l.id}
        />
      ))}
      {ui.topology.nodes.map((n) => (
        <NodeView
          key={n.id}
          node={n}
          selected={ui.selected?.kind === "node" && ui.selected.id === n.id}
          linkSource={ui.linkSource === n.id}
          templateType={ui.templates.find((t) => t.id === n.templateId)?.type ?? "host"}
          onClick={onNodeClick}
          onPointerDown={onNodePointerDown}
        />
      ))}
      {ui.placeTemplate ? (
        <text x={16} y={24} fill="var(--warn)" fontSize={13}>
          размещение: {ui.placeTemplate.name} — кликни по canvas
        </text>
      ) : null}
    </svg>
  );
}

function LinkView({
  link,
  a,
  b,
  selected,
}: {
  link: Link;
  a: NodeInstance | undefined;
  b: NodeInstance | undefined;
  selected: boolean;
}) {
  if (!a || !b) return null;
  const x1 = a.x + NODE_W / 2;
  const y1 = a.y + NODE_H / 2;
  const x2 = b.x + NODE_W / 2;
  const y2 = b.y + NODE_H / 2;
  const cls = `link-line${link.up ? "" : " down"}${selected ? " selected" : ""}`;
  return (
    <g
      onClick={(e) => {
        e.stopPropagation();
        store.set({ selected: { kind: "link", id: link.id }, placeTemplate: null });
      }}
    >
      <line className="link-hit" x1={x1} y1={y1} x2={x2} y2={y2} />
      <line className={cls} x1={x1} y1={y1} x2={x2} y2={y2} />
      {link.captureActive ? (
        <text className="link-capture" x={(x1 + x2) / 2 + 6} y={(y1 + y2) / 2 - 6}>
          pcap●
        </text>
      ) : null}
    </g>
  );
}

function NodeView({
  node,
  selected,
  linkSource,
  templateType,
  onClick,
  onPointerDown,
}: {
  node: NodeInstance;
  selected: boolean;
  linkSource: boolean;
  templateType: keyof typeof TYPE_META;
  onClick: (e: React.MouseEvent, node: NodeInstance) => void;
  onPointerDown: (e: React.PointerEvent, node: NodeInstance) => void;
}) {
  const meta = TYPE_META[templateType];
  return (
    <g
      className={`node-g${selected ? " selected" : ""}${linkSource ? " link-source" : ""}`}
      transform={`translate(${node.x}, ${node.y})`}
      onClick={(e) => onClick(e, node)}
      onPointerDown={(e) => onPointerDown(e, node)}
    >
      <rect className="node-rect" width={NODE_W} height={NODE_H} rx={10} />
      <circle cx={10} cy={10} r={4.5} fill={meta.color} />
      <text className="node-type-badge" x={10} y={13.5} fill="var(--bg)">
        {meta.glyph}
      </text>
      <circle className="node-state" cx={NODE_W - 12} cy={12} r={5} fill={STATE_COLOR[node.state]} />
      <text className="node-label" x={NODE_W / 2} y={NODE_H / 2 + 8}>
        {node.label}
      </text>
      <text x={NODE_W / 2} y={NODE_H - 6} textAnchor="middle" fontSize={10} fill="var(--text-dim)">
        {node.state}
      </text>
    </g>
  );
}
