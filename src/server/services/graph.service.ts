import { type SQL, sql } from "drizzle-orm";
import { db } from "@/server/db/client";

/**
 * Relationship graph: which source system feeds which CRM records, and how the
 * records connect (campaigns → client organizations → contacts, deals,
 * meetings; campaigns → open Action Centre items). Every count comes from this
 * app's own Postgres; nothing is fetched from Meerkats here.
 *
 * A record's source: its `external_source` (the system it was synced from), the
 * sending platform for campaigns, the meeting source for meetings, else "crm"
 * (entered in the app).
 */

export const GRAPH_ENTITIES = ["campaigns", "meetings", "organizations", "contacts", "deals", "actions"] as const;
export type GraphEntity = (typeof GRAPH_ENTITIES)[number];

type EntityDef = {
  /** FROM clause; the main row's alias is `x`. */
  from: SQL;
  /** The row's source system. */
  source: SQL;
  /** The breakdown shown when drilling into this entity. */
  group: SQL;
  where?: SQL;
};

const ENTITY: Record<GraphEntity, EntityDef> = {
  organizations: {
    from: sql`organizations x`,
    source: sql`coalesce(x.external_source, 'crm')`,
    group: sql`x.stage::text`,
  },
  campaigns: {
    from: sql`outbound_campaigns x`,
    source: sql`x.platform`,
    group: sql`coalesce(nullif(x.status, ''), 'unknown')`,
  },
  contacts: {
    from: sql`contacts x`,
    source: sql`coalesce(x.external_source, 'crm')`,
    group: sql`case when x.organization_id is null then 'unlinked' else 'linked' end`,
  },
  deals: {
    from: sql`deals x`,
    source: sql`coalesce(x.external_source, 'crm')`,
    group: sql`x.stage::text`,
  },
  meetings: {
    from: sql`meetings x`,
    source: sql`x.source::text`,
    group: sql`case when x.organization_id is null then 'unmatched' else 'matched' end`,
  },
  actions: {
    from: sql`action_items x left join outbound_campaigns c on c.id = x.campaign_id`,
    // Duplicate-outreach items name every platform involved ("instantly, smartlead").
    source: sql`case when x.kind = 'inbox_label' then 'masterinbox' when x.source like '%,%' then 'multiple' else coalesce(nullif(x.source, ''), c.platform, 'crm') end`,
    group: sql`x.kind::text`,
    where: sql`x.status = 'open'`,
  },
};

/** How records of two entities connect (the overview's entity → entity links). */
const LINKS: Array<{ from: GraphEntity; to: GraphEntity; count: SQL }> = [
  { from: "campaigns", to: "organizations", count: sql`select count(distinct client_id)::int n from outbound_campaigns where client_id is not null` },
  { from: "meetings", to: "organizations", count: sql`select count(*)::int n from meetings where organization_id is not null` },
  { from: "organizations", to: "contacts", count: sql`select count(*)::int n from contacts where organization_id is not null` },
  { from: "organizations", to: "deals", count: sql`select count(*)::int n from deals where organization_id is not null` },
  { from: "campaigns", to: "actions", count: sql`select count(*)::int n from action_items where status = 'open' and campaign_id is not null` },
];

const rows = async <T>(q: SQL) => ((await db.execute(q)).rows ?? []) as T[];
const whereAll = (...parts: Array<SQL | undefined>) => {
  const p = parts.filter((x): x is SQL => !!x);
  return p.length ? sql`where ${sql.join(p, sql` and `)}` : sql``;
};

export type GraphCount = { key: string; n: number };
export type GraphRecord = { id: string; title: string; detail: string | null; extra: string | null; href: string | null };

/** Records per (entity, source): the overview's source → entity links. */
async function sourceCounts(entity: GraphEntity) {
  const e = ENTITY[entity];
  return rows<GraphCount>(sql`select ${e.source} as key, count(*)::int as n from ${e.from} ${whereAll(e.where)} group by 1 order by 2 desc`);
}

/** Records of the focused selection, per related entity (the drill-down's right-hand column). */
async function related(entity: GraphEntity, filter: SQL): Promise<GraphCount[]> {
  const e = ENTITY[entity];
  const ids = sql`select x.id from ${e.from} ${filter}`;
  const q: Partial<Record<GraphEntity, SQL[]>> = {
    organizations: [
      sql`select 'campaigns' key, count(*)::int n from outbound_campaigns where client_id in (${ids})`,
      sql`select 'contacts', count(*)::int from contacts where organization_id in (${ids})`,
      sql`select 'deals', count(*)::int from deals where organization_id in (${ids})`,
      sql`select 'meetings', count(*)::int from meetings where organization_id in (${ids})`,
      sql`select 'actions', count(*)::int from action_items where status = 'open' and client_id in (${ids})`,
    ],
    campaigns: [
      sql`select 'organizations' key, count(distinct client_id)::int n from outbound_campaigns where id in (${ids}) and client_id is not null`,
      sql`select 'actions', count(*)::int from action_items where status = 'open' and campaign_id in (${ids})`,
    ],
    contacts: [
      sql`select 'organizations' key, count(distinct organization_id)::int n from contacts where id in (${ids}) and organization_id is not null`,
      sql`select 'deals', count(*)::int from deals where primary_contact_id in (${ids})`,
    ],
    deals: [sql`select 'organizations' key, count(distinct organization_id)::int n from deals where id in (${ids}) and organization_id is not null`],
    meetings: [sql`select 'organizations' key, count(distinct organization_id)::int n from meetings where id in (${ids}) and organization_id is not null`],
    actions: [
      sql`select 'campaigns' key, count(distinct campaign_id)::int n from action_items where id in (${ids}) and campaign_id is not null`,
      sql`select 'organizations', count(distinct client_id)::int from action_items where id in (${ids}) and client_id is not null`,
    ],
  };
  const parts = q[entity] ?? [];
  return parts.length ? rows<GraphCount>(sql.join(parts, sql` union all `)) : [];
}

/** The records behind a drill-down, newest or biggest first. */
async function records(entity: GraphEntity, filter: SQL, limit: number): Promise<GraphRecord[]> {
  const e = ENTITY[entity];
  const select: Record<GraphEntity, SQL> = {
    organizations: sql`select x.id::text id, x.name title, x.stage::text detail,
        (select count(*) from outbound_campaigns c where c.client_id = x.id)::text extra,
        '/organizations/' || x.id href
      from ${e.from} ${filter} order by (x.stage = 'prospect'), x.name`,
    campaigns: sql`select x.id::text id, x.name title, o.name detail, coalesce(t.sent, 0)::text extra,
        case when x.client_id is null then null else '/organizations/' || x.client_id end href
      from ${e.from} left join outbound_campaign_totals t on t.campaign_id = x.id left join organizations o on o.id = x.client_id
      ${filter} order by coalesce(t.sent, 0) desc, x.name`,
    contacts: sql`select x.id::text id, nullif(trim(x.first_name || ' ' || x.last_name), '') title, x.email detail, o.name extra,
        '/contacts/' || x.id href
      from ${e.from} left join organizations o on o.id = x.organization_id ${filter} order by x.created_at desc`,
    deals: sql`select x.id::text id, x.name title, x.stage::text detail, case when x.amount is null then null else x.currency || ' ' || x.amount::text end extra,
        '/deals/' || x.id href
      from ${e.from} ${filter} order by x.updated_at desc`,
    meetings: sql`select x.id::text id, x.title title, o.name detail, to_char(x.scheduled_start, 'YYYY-MM-DD') extra,
        '/meetings/' || x.id href
      from ${e.from} left join organizations o on o.id = x.organization_id ${filter} order by x.scheduled_start desc nulls last`,
    actions: sql`select x.id::text id, x.issue title, x.kind::text detail, x.priority::text extra,
        '/action-centre/' || x.id href
      from ${e.from} ${filter} order by x.detected_at desc`,
  };
  return rows<GraphRecord>(sql`${select[entity]} limit ${limit}`);
}

export type GraphOverview = {
  sources: Array<{ key: string; total: number }>;
  entities: Array<{ key: GraphEntity; total: number }>;
  feeds: Array<{ source: string; entity: GraphEntity; n: number }>;
  links: Array<{ from: GraphEntity; to: GraphEntity; n: number }>;
};

export type GraphFocus = {
  entity: GraphEntity;
  source: string | null;
  group: string | null;
  /** Sources feeding this entity (whole entity, not narrowed by source/group). */
  sources: GraphCount[];
  /** Breakdown of the entity, narrowed by source when one is picked. */
  groups: GraphCount[];
  /** Related records of the current selection (entity + source + group). */
  related: GraphCount[];
  total: number;
  records: GraphRecord[];
};

export const graphService = {
  async overview(): Promise<GraphOverview> {
    const perEntity = await Promise.all(GRAPH_ENTITIES.map(async (entity) => ({ entity, counts: await sourceCounts(entity) })));
    const feeds = perEntity.flatMap(({ entity, counts }) => counts.map((c) => ({ source: c.key, entity, n: c.n })));
    const totals = new Map<string, number>();
    for (const f of feeds) totals.set(f.source, (totals.get(f.source) ?? 0) + f.n);
    const links = await Promise.all(LINKS.map(async (l) => ({ from: l.from, to: l.to, n: (await rows<{ n: number }>(l.count))[0]?.n ?? 0 })));
    return {
      sources: [...totals.entries()].map(([key, total]) => ({ key, total })).sort((a, b) => b.total - a.total),
      entities: perEntity.map(({ entity, counts }) => ({ key: entity, total: counts.reduce((s, c) => s + c.n, 0) })),
      feeds,
      links: links.filter((l) => l.n > 0),
    };
  },

  async focus(entity: GraphEntity, source: string | null, group: string | null, limit = 50): Promise<GraphFocus> {
    const e = ENTITY[entity];
    const bySource = source ? sql`${e.source} = ${source}` : undefined;
    const byGroup = group ? sql`${e.group} = ${group}` : undefined;
    const filter = whereAll(e.where, bySource, byGroup);
    const [sources, groups, rel, [{ n: total } = { n: 0 }], recs] = await Promise.all([
      sourceCounts(entity),
      rows<GraphCount>(sql`select ${e.group} as key, count(*)::int as n from ${e.from} ${whereAll(e.where, bySource)} group by 1 order by 2 desc limit 12`),
      related(entity, filter),
      rows<{ n: number }>(sql`select count(*)::int n from ${e.from} ${filter}`),
      records(entity, filter, limit),
    ]);
    return { entity, source, group, sources, groups, related: rel.filter((r) => r.n > 0), total, records: recs };
  },

  /** Entities a source feeds, for a source-only drill-down. */
  async sourceFeeds(source: string): Promise<GraphCount[]> {
    const counts = await Promise.all(
      GRAPH_ENTITIES.map(async (entity) => {
        const e = ENTITY[entity];
        const [{ n } = { n: 0 }] = await rows<{ n: number }>(sql`select count(*)::int n from ${e.from} ${whereAll(e.where, sql`${e.source} = ${source}`)}`);
        return { key: entity, n };
      }),
    );
    return counts.filter((c) => c.n > 0);
  },
};
