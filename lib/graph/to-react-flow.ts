import { MarkerType, Position, type Edge, type Node } from "@xyflow/react";
import type { GraphSymbol, Neighbor } from "./traverse";

export function toReactFlow(center: GraphSymbol, neighbors: Neighbor[]) {
  const connected = new Map<number, Neighbor>();
  // Calls are the primary code paths. Fill the rest with other relationships.
  const sorted = [...neighbors].sort((a, b) => Number(b.edgeType === "calls") - Number(a.edgeType === "calls"));
  for (const neighbor of sorted) {
    if (!connected.has(neighbor.id) && connected.size < 12) connected.set(neighbor.id, neighbor);
  }
  const node = (symbol: GraphSymbol, x: number, y: number, selected: boolean): Node => ({
    id: String(symbol.id),
    position: { x, y },
    data: { label: symbol.name.length > 24 ? `${symbol.name.slice(0, 23)}…` : symbol.name },
    sourcePosition: Position.Right,
    targetPosition: Position.Left,
    style: {
      width: 196, background: selected ? "var(--primary)" : "var(--card)", color: selected ? "var(--primary-foreground)" : "var(--foreground)",
      borderColor: "var(--border)", fontFamily: "monospace",
    },
    ariaLabel: `${symbol.name} in ${symbol.path}`,
  });
  const nodes = [node(center, 0, 0, true)];
  for (const direction of ["in", "out"] as const) {
    const side = [...connected.values()].filter(neighbor => neighbor.direction === direction);
    side.forEach((symbol, index) => nodes.push(node(symbol, direction === "in" ? -300 : 300,
      (index - (side.length - 1) / 2) * 66, false)));
  }
  const edges: Edge[] = neighbors.filter(neighbor => connected.has(neighbor.id)).map(neighbor => {
    const [source, target] = (neighbor.direction === "in" ? [neighbor.id, center.id] : [center.id, neighbor.id]).map(String);
    return { id: `${source}-${target}-${neighbor.edgeType}`, source, target,
      label: neighbor.edgeType === "tested_by" ? "test import" : neighbor.edgeType,
      type: "smoothstep", markerEnd: { type: MarkerType.ArrowClosed } };
  });
  return { nodes, edges };
}
