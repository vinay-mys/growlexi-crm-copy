import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { z } from "zod";
import { GRAPH_ENTITIES, type GraphEntity, graphService } from "@/server/services/graph.service";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { type GraphEdge, type GraphNode, RelationshipGraph } from "@/components/relationship-graph";
import { platformLabel } from "@/lib/platforms";

export const dynamic = "force-dynamic";

const Query = z.object({
  entity: z.enum(GRAPH_ENTITIES).optional().catch(undefined),
  source: z.string().trim().min(1).max(64).optional().catch(undefined),
  group: z.string().trim().min(1).max(64).optional().catch(undefined),
});

/** Overview order: activity first, then the organizations they land on, then what hangs off those. */
const OVERVIEW_ORDER: GraphEntity[] = ["campaigns", "meetings", "organizations", "contacts", "deals", "actions"];

/** Connections: which source feeds which records, and how records connect; every node drills down. */
export default async function ConnectionsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const q = Query.parse(await searchParams);
  const [t, ts, tds, tk, format] = await Promise.all([
    getTranslations("graph"),
    getTranslations("crm.stages.org"),
    getTranslations("crm.stages.deal"),
    getTranslations("actions.kindShort"),
    getFormatter(),
  ]);
  const n = (v: number) => format.number(v);
  const href = (p: { entity?: string; source?: string; group?: string }) => {
    const s = new URLSearchParams(Object.entries(p).filter(([, v]) => v) as [string, string][]).toString();
    return s ? `/connections?${s}` : "/connections";
  };
  const sourceLabel = (key: string) => (t.has(`source.${key}`) ? t(`source.${key}`) : platformLabel(key));
  const entityLabel = (key: string) => t(`entity.${key}`);
  const groupLabel = (entity: GraphEntity, key: string) => {
    if (entity === "organizations" && ts.has(key)) return ts(key);
    if (entity === "deals" && tds.has(key)) return tds(key);
    if (entity === "actions" && tk.has(key)) return tk(key);
    if (t.has(`group.${key}`)) return t(`group.${key}`);
    return key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, " ");
  };

  let columns: GraphNode[][];
  let headings: string[];
  let edges: GraphEdge[] = [];
  let arcs: GraphEdge[] = [];
  let focus: Awaited<ReturnType<typeof graphService.focus>> | null = null;

  if (q.entity) {
    // Entity drill-down: its sources → the entity → its breakdown, plus what the selection links to.
    focus = await graphService.focus(q.entity, q.source ?? null, q.group ?? null);
    const entityId = `entity:${q.entity}`;
    const entityTotal = focus.sources.reduce((s, c) => s + c.n, 0);
    headings = [t("col.sources"), t("col.records"), t("col.breakdown"), t("col.linked")];
    columns = [
      focus.sources.map((s) => ({
        id: `source:${s.key}`,
        label: sourceLabel(s.key),
        sub: t("records", { count: s.n, n: n(s.n) }),
        href: href({ entity: q.entity, source: q.source === s.key ? undefined : s.key }),
        tone: "source" as const,
        active: q.source === s.key,
      })),
      [{ id: entityId, label: entityLabel(q.entity), sub: t("records", { count: entityTotal, n: n(entityTotal) }), href: href({ entity: q.entity }), tone: "entity", active: !q.source && !q.group }],
      focus.groups.map((g) => ({
        id: `group:${g.key}`,
        label: groupLabel(q.entity!, g.key),
        sub: n(g.n),
        href: href({ entity: q.entity, source: q.source, group: q.group === g.key ? undefined : g.key }),
        tone: "group" as const,
        active: q.group === g.key,
      })),
      focus.related.map((r) => ({
        id: `related:${r.key}`,
        label: entityLabel(r.key),
        sub: t("linkedCount", { n: n(r.n) }),
        href: href({ entity: r.key }),
        tone: "related" as const,
      })),
    ];
    edges = [
      ...focus.sources.map((s) => ({ from: `source:${s.key}`, to: entityId, n: s.n, label: n(s.n) })),
      ...focus.groups.map((g) => ({ from: entityId, to: `group:${g.key}`, n: g.n, label: n(g.n) })),
      ...focus.related.map((r) => ({ from: entityId, to: `related:${r.key}`, n: r.n, label: n(r.n) })),
    ];
  } else if (q.source) {
    // Source drill-down: the record types this source feeds.
    const feeds = await graphService.sourceFeeds(q.source);
    headings = [t("col.sources"), t("col.records")];
    columns = [
      [{ id: `source:${q.source}`, label: sourceLabel(q.source), sub: t("records", { count: feeds.reduce((s, f) => s + f.n, 0), n: n(feeds.reduce((s, f) => s + f.n, 0)) }), tone: "source", active: true }],
      feeds.map((f) => ({ id: `entity:${f.key}`, label: entityLabel(f.key), sub: n(f.n), href: href({ entity: f.key, source: q.source }), tone: "entity" as const })),
    ];
    edges = feeds.map((f) => ({ from: `source:${q.source}`, to: `entity:${f.key}`, n: f.n, label: n(f.n) }));
  } else {
    // Overview: every source → the record types it feeds; arcs show how records connect.
    const o = await graphService.overview();
    const totals = new Map(o.entities.map((e) => [e.key, e.total]));
    headings = [t("col.sources"), t("col.records")];
    columns = [
      o.sources.map((s) => ({ id: `source:${s.key}`, label: sourceLabel(s.key), sub: t("records", { count: s.total, n: n(s.total) }), href: href({ source: s.key }), tone: "source" as const })),
      OVERVIEW_ORDER.map((key) => ({
        id: `entity:${key}`,
        label: entityLabel(key),
        sub: t("records", { count: totals.get(key) ?? 0, n: n(totals.get(key) ?? 0) }),
        href: href({ entity: key }),
        tone: "entity" as const,
      })),
    ];
    edges = o.feeds.map((f) => ({ from: `source:${f.source}`, to: `entity:${f.entity}`, n: f.n, label: n(f.n) }));
    arcs = o.links.map((l) => ({ from: `entity:${l.from}`, to: `entity:${l.to}`, n: l.n, label: n(l.n) }));
  }

  const crumbs = [
    { label: t("crumbAll"), href: "/connections" },
    ...(q.source ? [{ label: sourceLabel(q.source), href: href({ source: q.source }) }] : []),
    ...(q.entity ? [{ label: entityLabel(q.entity), href: href({ entity: q.entity, source: q.source }) }] : []),
    ...(q.entity && q.group ? [{ label: groupLabel(q.entity, q.group), href: href(q) }] : []),
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-serif text-h3 font-normal text-ink">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>

      <nav aria-label={t("crumbLabel")} className="flex flex-wrap items-center gap-1.5 text-sm">
        {crumbs.map((c, i) => (
          <span key={c.href + i} className="flex items-center gap-1.5">
            {i > 0 ? <span className="text-muted-foreground">›</span> : null}
            {i === crumbs.length - 1 ? (
              <span aria-current="page" className="font-medium">
                {c.label}
              </span>
            ) : (
              <Link href={c.href} className="text-link underline-offset-4 hover:underline">
                {c.label}
              </Link>
            )}
          </span>
        ))}
      </nav>

      <Card>
        <CardHeader>
          <CardTitle>{q.entity ? t("focusTitle", { entity: entityLabel(q.entity) }) : q.source ? t("sourceTitle", { source: sourceLabel(q.source) }) : t("overviewTitle")}</CardTitle>
          <CardDescription>{q.entity ? t("focusHelp") : q.source ? t("sourceHelp") : t("overviewHelp")}</CardDescription>
        </CardHeader>
        <div className="overflow-x-auto px-4 pb-4">
          {columns.some((c) => c.length) ? (
            <RelationshipGraph columns={columns} headings={headings} edges={edges} arcs={arcs} ariaLabel={t("graphLabel")} />
          ) : (
            <p className="py-8 text-center text-sm text-muted-foreground">{t("empty")}</p>
          )}
        </div>
        {!q.entity && !q.source ? <p className="px-6 pb-5 text-xs text-muted-foreground">{t("legend")}</p> : null}
      </Card>

      {focus ? (
        <Card>
          <CardHeader>
            <CardTitle>{crumbs.slice(1).map((c) => c.label).join(" · ")}</CardTitle>
            <CardDescription>
              {focus.total > focus.records.length
                ? t("showing", { shown: n(focus.records.length), total: n(focus.total) })
                : t("records", { count: focus.total, n: n(focus.total) })}
            </CardDescription>
          </CardHeader>
          {focus.records.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t(`cols.${focus.entity}.title`)}</TableHead>
                  <TableHead>{t(`cols.${focus.entity}.detail`)}</TableHead>
                  <TableHead className="text-right">{t(`cols.${focus.entity}.extra`)}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {focus.records.map((r) => {
                  const detail = r.detail ? (["organizations", "deals", "actions"].includes(focus.entity) ? groupLabel(focus.entity, r.detail) : r.detail) : "—";
                  const extra = r.extra == null ? "—" : focus.entity === "campaigns" || focus.entity === "organizations" ? n(Number(r.extra)) : r.extra;
                  return (
                    <TableRow key={r.id}>
                      <TableCell className="max-w-[28rem] truncate font-medium">
                        {r.href ? (
                          <Link href={r.href} className="text-link underline-offset-4 hover:underline">
                            {r.title ?? t("untitled")}
                          </Link>
                        ) : (
                          (r.title ?? t("untitled"))
                        )}
                      </TableCell>
                      <TableCell className="text-muted-foreground">{detail}</TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{extra}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          ) : (
            <p className="px-6 pb-6 text-sm text-muted-foreground">{t("noRecords")}</p>
          )}
        </Card>
      ) : null}
    </div>
  );
}
