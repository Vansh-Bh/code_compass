"use client";

import { Background, Controls, ReactFlow } from "@xyflow/react";
import { useRouter } from "next/navigation";
import { useMemo } from "react";
import { toReactFlow } from "@/lib/graph/to-react-flow";
import type { GraphSymbol, Neighbor } from "@/lib/graph/traverse";

export function SymbolGraph({ center, neighbors, repositoryHref }: {
  center: GraphSymbol; neighbors: Neighbor[]; repositoryHref: string;
}) {
  const router = useRouter();
  const { nodes, edges } = useMemo(() => toReactFlow(center, neighbors), [center, neighbors]);
  return <div className="space-y-2">
    <div className="h-96 overflow-hidden rounded-lg border bg-muted/40" aria-label="Symbol relationship graph">
      <ReactFlow nodes={nodes} edges={edges} nodesDraggable={false} nodesConnectable={false} edgesFocusable={false}
        onNodeClick={(_event, node) => { if (node.id !== String(center.id)) router.push(`${repositoryHref}/symbol/${node.id}`); }}
        fitView fitViewOptions={{ padding: "30px", maxZoom: 1 }} minZoom={0.25}>
        <Background gap={16} />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
    <p className="text-xs text-muted-foreground">Select a symbol to continue along the code path. The graph shows up to 12 neighbors.</p>
  </div>;
}
