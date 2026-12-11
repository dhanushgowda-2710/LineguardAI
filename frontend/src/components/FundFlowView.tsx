import dagre from "@dagrejs/dagre";
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useEffect, useMemo, useState } from "react";
import { getGraph } from "../api";
import type { FundFlowGraph, GraphNode } from "../types";
import { cleanDisplayLabel } from "../utils/display";

interface FundFlowViewProps {
  caseId: string;
}

interface CustomNodeData extends Record<string, unknown> {
  label: string;
  role: string;
  simulated: boolean;
}

const NODE_WIDTH = 220;
const NODE_HEIGHT = 82;

function roleSubtitle(role: string): string {
  switch (role) {
    case "merchant":
      return "Merchant Account";
    case "disputed_payer":
      return "Disputed Credit Payer";
    case "recipient":
      return "24h Outgoing Debit";
    case "recipient_other":
      return "Collapsed Recipients";
    case "upstream_simulated":
      return "Upstream Account";
    case "gap":
      return "Missing Link";
    default:
      return role;
  }
}

function FlowPartyNode({ data }: NodeProps<Node<CustomNodeData>>) {
  const isMerchant = data.role === "merchant";
  const isGap = data.role === "gap";
  const isUpstream = data.role === "upstream_simulated";

  if (isGap) {
    return (
      <div className="flex h-16 w-16 flex-col items-center justify-center rounded-full border-2 border-dashed border-amber-600 bg-amber-50 text-center shadow-xs">
        <Handle type="target" position={Position.Left} className="bg-amber-700!" />
        <span className="text-xl font-bold text-amber-900">?</span>
        <Handle type="source" position={Position.Right} className="bg-amber-700!" />
      </div>
    );
  }

  return (
    <div
      className={`min-h-[82px] w-[220px] rounded-xl border px-3.5 py-2.5 shadow-xs ${
        isMerchant
          ? "border-[#0F2942] bg-[#0F2942] text-white"
          : "border-slate-300 bg-white text-slate-900"
      }`}
    >
      <Handle
        type="target"
        position={Position.Left}
        className={isMerchant ? "bg-white!" : "bg-slate-600!"}
      />
      <div className="flex items-center justify-between gap-2">
        <span
          className={`text-[10px] font-semibold uppercase tracking-wider ${
            isMerchant ? "text-slate-300" : "text-slate-500"
          }`}
        >
          {roleSubtitle(data.role)}
        </span>
        {isUpstream && data.simulated && (
          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
            UPSTREAM
          </span>
        )}
      </div>
      <div className="mt-1 line-clamp-2 text-sm leading-snug font-semibold" title={data.label}>
        {cleanDisplayLabel(data.label)}
      </div>
      <Handle
        type="source"
        position={Position.Right}
        className={isMerchant ? "bg-white!" : "bg-slate-600!"}
      />
    </div>
  );
}

const nodeTypes = {
  party: FlowPartyNode,
};

function layoutGraphLeftToRight(graph: FundFlowGraph): {
  nodes: Node<CustomNodeData>[];
  edges: Edge[];
} {
  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({ rankdir: "LR", nodesep: 56, ranksep: 160, marginx: 20, marginy: 20 });

  for (const node of graph.nodes) {
    const isGap = node.role === "gap";
    g.setNode(node.id, {
      width: isGap ? 64 : NODE_WIDTH,
      height: isGap ? 64 : NODE_HEIGHT,
    });
  }

  for (const edge of graph.edges) {
    g.setEdge(edge.source, edge.target);
  }

  dagre.layout(g);

  const rawNodes = graph.nodes.map((node: GraphNode) => {
    const pos = g.node(node.id);
    const w = node.role === "gap" ? 64 : NODE_WIDTH;
    const h = node.role === "gap" ? 64 : NODE_HEIGHT;
    return {
      node,
      x: (pos?.x ?? 0) - w / 2,
      y: (pos?.y ?? 0) - h / 2,
      w,
      h,
    };
  });

  const minX = rawNodes.reduce((m, n) => Math.min(m, n.x), Infinity);
  const maxX = rawNodes.reduce((m, n) => Math.max(m, n.x + n.w), -Infinity);
  const minY = rawNodes.reduce((m, n) => Math.min(m, n.y), Infinity);
  const maxY = rawNodes.reduce((m, n) => Math.max(m, n.y + n.h), -Infinity);
  const offsetX = Number.isFinite(minX) ? (minX + maxX) / 2 : 0;
  const offsetY = Number.isFinite(minY) ? (minY + maxY) / 2 : 0;

  const flowNodes: Node<CustomNodeData>[] = rawNodes.map(({ node, x, y }) => ({
    id: node.id,
    type: "party",
    position: {
      x: x - offsetX,
      y: y - offsetY,
    },
    data: {
      label: node.label,
      role: node.role,
      simulated: node.simulated,
    },
  }));

  const flowEdges: Edge[] = graph.edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    label: edge.label,
    animated: false,
    markerEnd: {
      type: MarkerType.ArrowClosed,
      color: edge.dashed ? "#b45309" : "#334155",
    },
    style: edge.dashed
      ? { stroke: "#b45309", strokeWidth: 2, strokeDasharray: "6 4" }
      : { stroke: "#334155", strokeWidth: 1.75 },
    labelStyle: {
      fontSize: 11,
      fontWeight: 600,
      fill: edge.dashed ? "#92400e" : "#1e293b",
    },
    labelBgStyle: {
      fill: "#ffffff",
      fillOpacity: 0.92,
    },
    labelBgPadding: [6, 3] as [number, number],
    labelBgBorderRadius: 6,
  }));

  return { nodes: flowNodes, edges: flowEdges };
}

export function FundFlowView({ caseId }: FundFlowViewProps) {
  const [graph, setGraph] = useState<FundFlowGraph | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    getGraph(caseId)
      .then((data) => {
        if (active) setGraph(data);
      })
      .catch((err: Error) => {
        if (active) setError(err.message || "Could not load fund-flow graph.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [caseId]);

  const layout = useMemo(() => {
    if (!graph) return { nodes: [], edges: [] };
    return layoutGraphLeftToRight(graph);
  }, [graph]);

  if (loading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-sm text-slate-600">
        Loading fund-flow diagram...
      </div>
    );
  }

  if (error || !graph) {
    return (
      <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
        {error ?? "Fund-flow graph unavailable."}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="h-[460px] w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
        <ReactFlow
          key={`${caseId}-${layout.nodes.length}-${layout.edges.length}`}
          nodes={layout.nodes}
          edges={layout.edges}
          nodeTypes={nodeTypes}
          fitView
          minZoom={0.35}
          maxZoom={1.15}
          fitViewOptions={{ padding: 0.22 }}
          proOptions={{ hideAttribution: true }}
        >
          <Background color="#cbd5e1" gap={18} />
          <Controls position="top-right" />
        </ReactFlow>
      </div>

      <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-medium text-slate-800">
        Only recorded transfers from the statement (and upstream account records where supplied) are
        drawn. This does not imply the same physical rupees travelled from one account to another.
      </p>
    </div>
  );
}
