/**
 * Relationship graph, drawn as plain SVG on the server: columns of nodes,
 * curved links between them with a count on each, and every node a link to
 * its drill-down. No client JavaScript.
 */

export type GraphNodeTone = "source" | "entity" | "group" | "related";

export type GraphNode = {
  id: string;
  label: string;
  /** Second line, e.g. "14,444 records". */
  sub?: string;
  href?: string;
  tone: GraphNodeTone;
  active?: boolean;
};

export type GraphEdge = {
  from: string;
  to: string;
  /** Count shown on the link; also sets its weight. */
  n: number;
  label: string;
};

const NODE_W = 196;
const NODE_H = 52;
const V_GAP = 16;
const COL_GAP = 96;
const PAD = 16;
const HEAD_H = 28;

const TONE: Record<GraphNodeTone, { fill: string; stroke: string; text: string; sub: string }> = {
  source: { fill: "var(--charcoal)", stroke: "var(--charcoal)", text: "var(--on-charcoal)", sub: "var(--lime)" },
  entity: { fill: "var(--lime-tint)", stroke: "var(--lime-ink)", text: "var(--ink)", sub: "var(--lime-ink)" },
  group: { fill: "var(--surface)", stroke: "var(--line-strong)", text: "var(--ink)", sub: "var(--ink-muted)" },
  related: { fill: "var(--surface-warm)", stroke: "var(--line)", text: "var(--ink)", sub: "var(--ink-muted)" },
};

const weight = (n: number) => 1.25 + Math.min(5, Math.log10(n + 1) * 1.3);
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

export function RelationshipGraph({
  columns,
  headings,
  edges,
  arcs = [],
  ariaLabel,
}: {
  columns: GraphNode[][];
  headings: string[];
  edges: GraphEdge[];
  /** Links between nodes of the same column, drawn as arcs on its right. */
  arcs?: GraphEdge[];
  ariaLabel: string;
}) {
  const rowsMax = Math.max(1, ...columns.map((c) => c.length));
  const bodyH = rowsMax * NODE_H + (rowsMax - 1) * V_GAP;
  const arcRoom = arcs.length ? 150 : 0;
  const width = PAD * 2 + columns.length * NODE_W + (columns.length - 1) * COL_GAP + arcRoom;
  const height = PAD * 2 + HEAD_H + bodyH;

  const pos = new Map<string, { x: number; y: number; col: number; row: number }>();
  columns.forEach((col, c) => {
    const colH = col.length * NODE_H + (col.length - 1) * V_GAP;
    const top = PAD + HEAD_H + (bodyH - colH) / 2;
    col.forEach((node, r) => pos.set(node.id, { x: PAD + c * (NODE_W + COL_GAP), y: top + r * (NODE_H + V_GAP), col: c, row: r }));
  });

  const link = (e: GraphEdge, i: number) => {
    const a = pos.get(e.from);
    const b = pos.get(e.to);
    if (!a || !b) return null;
    const x1 = a.x + NODE_W;
    const y1 = a.y + NODE_H / 2;
    const x2 = b.x;
    const y2 = b.y + NODE_H / 2;
    const k = (x2 - x1) / 2;
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    return (
      <g key={`e${i}`}>
        <path d={`M${x1},${y1} C${x1 + k},${y1} ${x2 - k},${y2} ${x2},${y2}`} fill="none" stroke="var(--line-strong)" strokeOpacity={0.55} strokeWidth={weight(e.n)} />
        <EdgeLabel x={mx} y={my} text={e.label} />
      </g>
    );
  };

  const arc = (e: GraphEdge, i: number) => {
    const a = pos.get(e.from);
    const b = pos.get(e.to);
    if (!a || !b) return null;
    const x = a.x + NODE_W;
    const y1 = a.y + NODE_H / 2;
    const y2 = b.y + NODE_H / 2;
    const reach = 36 + Math.abs(b.row - a.row) * 24;
    return (
      <g key={`a${i}`}>
        <path d={`M${x},${y1} C${x + reach},${y1} ${x + reach},${y2} ${x + 2},${y2}`} fill="none" stroke="var(--lime-ink)" strokeOpacity={0.6} strokeWidth={weight(e.n)} markerEnd="url(#rg-arrow)" />
        <EdgeLabel x={x + reach * 0.75} y={(y1 + y2) / 2} text={e.label} />
      </g>
    );
  };

  return (
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={ariaLabel} className="h-auto w-full" style={{ minWidth: Math.round(width * 0.85), maxWidth: width * 1.25 }}>
      <defs>
        <marker id="rg-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M0,0 L8,4 L0,8 z" fill="var(--lime-ink)" />
        </marker>
      </defs>
      {headings.map((h, c) =>
        columns[c]?.length ? (
          <text key={h} x={PAD + c * (NODE_W + COL_GAP)} y={PAD + 12} fontSize={11} fontWeight={600} fill="var(--ink-muted)" style={{ textTransform: "uppercase", letterSpacing: "0.06em" }}>
            {h}
          </text>
        ) : null,
      )}
      {edges.map(link)}
      {arcs.map(arc)}
      {columns.flat().map((node) => {
        const p = pos.get(node.id)!;
        const tone = TONE[node.tone];
        const body = (
          <g>
            <title>{node.sub ? `${node.label} · ${node.sub}` : node.label}</title>
            <rect
              x={p.x}
              y={p.y}
              width={NODE_W}
              height={NODE_H}
              rx={12}
              fill={tone.fill}
              stroke={node.active ? "var(--lime-ink)" : tone.stroke}
              strokeWidth={node.active ? 3 : 1}
            />
            <text x={p.x + 14} y={p.y + (node.sub ? 22 : 31)} fontSize={13} fontWeight={500} fill={tone.text}>
              {clip(node.label, 24)}
            </text>
            {node.sub ? (
              <text x={p.x + 14} y={p.y + 39} fontSize={11.5} fontWeight={600} fill={tone.sub}>
                {clip(node.sub, 28)}
              </text>
            ) : null}
          </g>
        );
        return node.href ? (
          <a key={node.id} href={node.href} className="cursor-pointer [&_rect]:transition-[stroke-width] hover:[&_rect]:stroke-[3px] focus-visible:outline-none focus-visible:[&_rect]:stroke-[var(--focus)] focus-visible:[&_rect]:stroke-[3px]">
            {body}
          </a>
        ) : (
          <g key={node.id}>{body}</g>
        );
      })}
    </svg>
  );
}

function EdgeLabel({ x, y, text }: { x: number; y: number; text: string }) {
  const w = Math.max(28, text.length * 6.6 + 12);
  return (
    <g>
      <rect x={x - w / 2} y={y - 9} width={w} height={18} rx={9} fill="var(--surface)" stroke="var(--line)" />
      <text x={x} y={y + 4} fontSize={11} fontWeight={600} textAnchor="middle" fill="var(--ink-body)">
        {text}
      </text>
    </g>
  );
}
