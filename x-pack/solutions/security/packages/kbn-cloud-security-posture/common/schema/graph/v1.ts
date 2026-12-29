/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import { MAX_SUMMARY_TEXT_LENGTH } from '@kbn/entity-store/common/entity_summary';

export const INDEX_PATTERN_REGEX = /^[^A-Z^\\/?"<>|\s#,]+$/;

// ---------------------------------------------------------------------------
// Array size ceilings (`maxSize`) for `schema.arrayOf` — DoS protection.
// Every value is derived from the ES|QL execution limits of the graph queries so
// validation never rejects an input/output the queries can legitimately produce,
// while still rejecting abusive payloads (flagged by GitHub Advanced Security as
// `js/kibana/unbounded-array-in-schema`).
// ---------------------------------------------------------------------------

// ES|QL caps a single query result at 10,000 rows by default
// (`esql.query.result_truncation_max_size`). This is the hard upper bound for any
// collection assembled from one query result.
const ESQL_MAX_RESULT_ROWS = 10_000;

// The events graph query applies an explicit `LIMIT 1000`, and queries without an
// explicit LIMIT (e.g. relationships) fall back to the ES|QL default of 1,000
// rows. This bounds how many event/alert rows — and the IPs/country codes
// aggregated from them — can feed a single graph.
const ESQL_DEFAULT_ROW_LIMIT = 1_000;

// Entity IDs accepted for relationship/enrichment lookups. Enrichment is chunked
// at 1,000 IDs per ES|QL query (`fetch_entity_enrichment.ts`); 5,000 caps the
// request at five chunks.
export const ENTITY_IDS_MAX_SIZE = 5_000;

// Origin event IDs that seed graph traversal — bounded by the number of events a
// single graph can display (the events query `LIMIT 1000`).
const ORIGIN_EVENT_IDS_MAX_SIZE = ESQL_DEFAULT_ROW_LIMIT;

// Pinned node IDs preserved across graph refreshes.
const PINNED_IDS_MAX_SIZE = 1024;

// Index patterns fanned into a single `FROM idx1,idx2,...` ES|QL source.
export const INDEX_PATTERNS_MAX_SIZE = 100;

// Boolean clauses per section (filter/must/should/must_not) of the user ES query.
const ES_QUERY_CLAUSES_MAX_SIZE = 100;

// IPs aggregated onto a single node/entity/event via `VALUES()`, bounded by the
// default ES|QL row limit of contributing event rows.
export const IPS_MAX_SIZE = ESQL_DEFAULT_ROW_LIMIT;

// ISO 3166-1 alpha-2 country codes (~249 currently assigned); 250 covers the set.
export const COUNTRY_CODES_MAX_SIZE = 250;

// Asset criticality distribution entries on a node — one per distinct criticality
// level. Bounded by the cardinality of the entity-store criticality enum
// (low/medium/high/extreme_impact).
export const ASSET_CRITICALITY_LEVELS_MAX_SIZE = 4;

// Integration/dataset names collected onto a single entity (`entity.source`). The entity
// store accumulates one value per distinct event.module / event.dataset /
// data_stream.dataset an entity was seen in; 100 is well above the number of integrations
// a single entity realistically merges from (observed cases carry under 10).
export const ENTITY_SOURCES_MAX_SIZE = 100;

// Bound for the persisted AI summary text surfaced on the origin entity (or the actors of the
// origin events). Mirrors the entity
// store's own summary limit so a summary it persists can never fail response validation.
export const AI_SUMMARY_TEXT_MAX_LENGTH = MAX_SUMMARY_TEXT_LENGTH;

// Documents aggregated onto a single graph node, bounded by the events query limit.
const DOCUMENTS_DATA_MAX_SIZE = ESQL_DEFAULT_ROW_LIMIT;

// Nodes/edges in a graph response. The events (`LIMIT 1000`) and relationship
// (default 1,000) queries each emit at most `ESQL_DEFAULT_ROW_LIMIT` rows, each
// contributing a bounded number of node/edge references; the ES|QL hard cap of
// 10,000 rows is a safe ceiling for the deduplicated result.
const GRAPH_NODES_MAX_SIZE = ESQL_MAX_RESULT_ROWS;
const GRAPH_EDGES_MAX_SIZE = ESQL_MAX_RESULT_ROWS;

// Informational status messages (currently only `REACHED_NODES_LIMIT`).
const GRAPH_MESSAGES_MAX_SIZE = 100;

// Detail endpoints (events/entities) are server-paginated; a response page holds
// at most this many records (matches the `page.size` ceiling).
export const DETAIL_PAGE_SIZE_MAX = 100;

// ---------------------------------------------------------------------------
// String length ceilings (`maxLength`) for `schema.string` — DoS protection.
// ---------------------------------------------------------------------------

// Elasticsearch document `_id` values used to seed graph traversal and fetch
// event details. Elasticsearch limits `_id` values to 512 bytes.
export const ES_DOCUMENT_ID_MAX_LENGTH = 512;

// Individual index-pattern strings (e.g. "logs-*",
// ".alerts-security.alerts-*"). ES index/data-stream names are capped at
// 255 bytes; 256 covers patterns with a trailing wildcard.
export const INDEX_PATTERN_MAX_LENGTH = 256;

// ISO 8601 / epoch-ms timestamp strings used as range bounds (`start`, `end`).
// Millisecond-precision ISO is 24 chars; epoch-ms as a string is 13 digits;
// 100 covers all valid forms with generous headroom.
export const TIMESTAMP_STRING_MAX_LENGTH = 100;

// Full entity EUIDs passed to entity-detail endpoints. EUIDs are compound
// strings (e.g. "user~name~domain~host") and can exceed typical ID lengths;
// 1024 is a conservative ceiling.
export const ENTITY_EUID_MAX_LENGTH = 1024;

/**
 * CPS project routing expressions accepted by the Graph API.
 * Values mirror `@kbn/cps-server-utils` (server-only package); declared here so the
 * shared-common schema can validate without depending on a server-side module.
 */
export const PROJECT_ROUTING_ORIGIN = '_alias:_origin' as const;
export const PROJECT_ROUTING_ALL = '_alias:*' as const;

export type ProjectRouting = typeof PROJECT_ROUTING_ORIGIN | typeof PROJECT_ROUTING_ALL;

/**
 * Entity ID for relationship queries.
 * isOrigin indicates whether this entity is the center/origin of the graph
 * (relevant when opening graph from entity flyout).
 */
export const entityIdSchema = schema.object({
  id: schema.string({ maxLength: ENTITY_EUID_MAX_LENGTH }),
  isOrigin: schema.boolean(),
});

export const graphRequestSchema = schema.object({
  nodesLimit: schema.maybe(schema.number()),
  showUnknownTarget: schema.maybe(schema.boolean()),
  // The entity view the graph follows, as in Entity Analytics. In `resolved` mode, with an
  // Enterprise license, an origin entity other entities resolve to shows its resolution group's
  // risk score; it also picks the AI summary variant. Absent means `single`.
  entityViewMode: schema.maybe(
    schema.oneOf([schema.literal('single'), schema.literal('resolved')])
  ),
  // Asks for the details only the interactive graph renders on the origin cards: the AI summary and
  // the risk level and change. Absent means none are read (no privilege check, no entity store or
  // risk score history read), so the non-interactive preview pays nothing for them.
  includeOriginDetails: schema.maybe(schema.boolean()),
  query: schema.object({
    pinnedIds: schema.maybe(
      schema.arrayOf(schema.string({ maxLength: ENTITY_EUID_MAX_LENGTH }), {
        maxSize: PINNED_IDS_MAX_SIZE,
      })
    ),
    // Origin event IDs - optional, may be empty when opening from entity flyout
    originEventIds: schema.maybe(
      schema.arrayOf(
        schema.object({
          id: schema.string({ maxLength: ES_DOCUMENT_ID_MAX_LENGTH }),
          isAlert: schema.boolean(),
        }),
        {
          maxSize: ORIGIN_EVENT_IDS_MAX_SIZE,
        }
      )
    ),
    // TODO: use zod for range validation instead of config schema
    start: schema.oneOf([
      schema.number(),
      schema.string({ maxLength: TIMESTAMP_STRING_MAX_LENGTH }),
    ]),
    end: schema.oneOf([schema.number(), schema.string({ maxLength: TIMESTAMP_STRING_MAX_LENGTH })]),
    indexPatterns: schema.maybe(
      schema.arrayOf(
        schema.string({
          minLength: 1,
          maxLength: INDEX_PATTERN_MAX_LENGTH,
          validate: (value) => {
            if (!INDEX_PATTERN_REGEX.test(value)) {
              return `Invalid index pattern: ${value}. Contains illegal characters.`;
            }
          },
        }),
        { minSize: 1, maxSize: INDEX_PATTERNS_MAX_SIZE }
      )
    ),
    esQuery: schema.maybe(
      schema.object({
        bool: schema.object({
          filter: schema.maybe(
            schema.arrayOf(schema.object({}, { unknowns: 'allow' }), {
              maxSize: ES_QUERY_CLAUSES_MAX_SIZE,
            })
          ),
          must: schema.maybe(
            schema.arrayOf(schema.object({}, { unknowns: 'allow' }), {
              maxSize: ES_QUERY_CLAUSES_MAX_SIZE,
            })
          ),
          should: schema.maybe(
            schema.arrayOf(schema.object({}, { unknowns: 'allow' }), {
              maxSize: ES_QUERY_CLAUSES_MAX_SIZE,
            })
          ),
          must_not: schema.maybe(
            schema.arrayOf(schema.object({}, { unknowns: 'allow' }), {
              maxSize: ES_QUERY_CLAUSES_MAX_SIZE,
            })
          ),
        }),
      })
    ),
    // Entity IDs for fetching relationships from entity store (optional, may be empty when opening from events flyout)
    entityIds: schema.maybe(schema.arrayOf(entityIdSchema, { maxSize: ENTITY_IDS_MAX_SIZE })),
    // CPS project routing applied only to logs/events queries.
    // Alerts and entity-store enrichment are always pinned to the origin project.
    projectRouting: schema.maybe(
      schema.oneOf([schema.literal(PROJECT_ROUTING_ALL), schema.literal(PROJECT_ROUTING_ORIGIN)])
    ),
  }),
});

export const DOCUMENT_TYPE_EVENT = 'event' as const;
export const DOCUMENT_TYPE_ALERT = 'alert' as const;
export const DOCUMENT_TYPE_ENTITY = 'entity' as const;

// Risk levels written by the risk engine (`calculated_level`), mirrored from
// security_solution's `RiskSeverity` so the shared-common schema does not depend on it.
export const RISK_LEVELS = ['Unknown', 'Low', 'Moderate', 'High', 'Critical'] as const;

export type RiskLevel = (typeof RISK_LEVELS)[number];

const riskLevelSchema = schema.oneOf([
  schema.literal(RISK_LEVELS[0]),
  schema.literal(RISK_LEVELS[1]),
  schema.literal(RISK_LEVELS[2]),
  schema.literal(RISK_LEVELS[3]),
  schema.literal(RISK_LEVELS[4]),
]);

export const entitySchema = schema.object({
  name: schema.maybe(schema.string()),
  type: schema.maybe(schema.string()),
  sub_type: schema.maybe(schema.string()),
  engine_type: schema.maybe(
    schema.oneOf([
      schema.literal('host'),
      schema.literal('user'),
      schema.literal('service'),
      schema.literal('generic'),
    ])
  ),
  host: schema.maybe(
    schema.object({
      ip: schema.maybe(schema.arrayOf(schema.string(), { maxSize: IPS_MAX_SIZE })),
    })
  ),
  availableInEntityStore: schema.maybe(schema.boolean()),
  // Normalized 0-100 risk score for this entity. Omitted when the entity has no score
  // (not in the entity store, or the risk score maintainer has not scored it yet) —
  // absent is not the same as zero. For the origin entity and the actors of the origin events,
  // an entity other entities resolve to carries its resolution group's score instead (Enterprise
  // license), as on the Entity Analytics pages.
  riskScore: schema.maybe(schema.number()),
  // The fields below are returned for the origin entity and the actors of the origin events only,
  // and each is omitted when absent.
  // Risk level matching `riskScore` (`entity.risk.calculated_level`, or the group's level).
  riskLevel: schema.maybe(riskLevelSchema),
  // `riskScore` minus the last score in the 2h before the graph's time range, as on the Entity
  // Analytics home page. Omitted when there is no score in that window.
  riskScoreChange: schema.maybe(schema.number()),
  // ISO timestamp of the score the change is measured from. Present with `riskScoreChange`.
  riskScoreChangeSince: schema.maybe(schema.string()),
  // Number of records the resolution group is resolved from (the target plus its aliases), for an
  // origin card entity other entities resolve to, in resolved mode with the origin details
  // (the interactive graph). Omitted otherwise.
  resolvedFromCount: schema.maybe(schema.number({ min: 2 })),
  // Raw asset criticality level for this entity (e.g. "extreme_impact"). Omitted when
  // unassigned. Node-level `assetCriticality` carries the same raw levels as a
  // distribution; see `entityNodeDataSchema`.
  assetCriticality: schema.maybe(schema.string()),
  // Integrations / datasets this entity was derived from (`entity.source`, e.g.
  // ["okta"] or ["endpoint", "system"]). The entity store collects these from
  // event.module / event.dataset / data_stream.dataset, so an entity merged from several
  // integrations carries several values. Omitted when the entity has none.
  //
  // Distinct from `sourceFields`, which holds the *event field values* that pointed at
  // this entity (e.g. `user.id`) and is used to query logs-*.
  sources: schema.maybe(schema.arrayOf(schema.string(), { maxSize: ENTITY_SOURCES_MAX_SIZE })),
  sourceFields: schema.maybe(schema.object({}, { unknowns: 'allow' })),
  // Persisted AI summary of the origin entity, or of an actor of an origin event. Omitted when the
  // entity has no summary (absent is not the same as empty) and never set on any other entity.
  // Carries only the text of the first highlight, which is what the card shows.
  aiSummary: schema.maybe(
    schema.object({
      text: schema.string({ maxLength: AI_SUMMARY_TEXT_MAX_LENGTH }),
    })
  ),
});

export const nodeDocumentDataSchema = schema.object({
  id: schema.string(),
  type: schema.oneOf([
    schema.literal(DOCUMENT_TYPE_EVENT),
    schema.literal(DOCUMENT_TYPE_ALERT),
    schema.literal(DOCUMENT_TYPE_ENTITY),
  ]),
  index: schema.maybe(schema.string()),
  event: schema.maybe(
    schema.object({
      id: schema.string(),
    })
  ),
  alert: schema.maybe(
    schema.object({
      ruleName: schema.maybe(schema.string()),
    })
  ),
  entity: schema.maybe(entitySchema),
});

export const REACHED_NODES_LIMIT = 'REACHED_NODES_LIMIT';

export const graphResponseSchema = () =>
  schema.object({
    nodes: schema.arrayOf(
      schema.oneOf([
        entityNodeDataSchema,
        connectorGroupNodeDataSchema,
        eventNodeDataSchema,
        relationshipNodeDataSchema,
      ]),
      { maxSize: GRAPH_NODES_MAX_SIZE }
    ),
    edges: schema.arrayOf(edgeDataSchema, { maxSize: GRAPH_EDGES_MAX_SIZE }),
    messages: schema.maybe(
      schema.arrayOf(schema.oneOf([schema.literal(REACHED_NODES_LIMIT)]), {
        maxSize: GRAPH_MESSAGES_MAX_SIZE,
      })
    ),
  });

export const nodeColorSchema = schema.oneOf([
  schema.literal('primary'),
  schema.literal('danger'),
  schema.literal('warning'),
]);

export const edgeColorSchema = schema.oneOf([
  schema.literal('primary'),
  schema.literal('danger'),
  schema.literal('warning'),
  schema.literal('subdued'),
]);

export const nodeKindSchema = schema.oneOf([
  schema.literal('entity'),
  schema.literal('event'),
  schema.literal('connectorGroup'),
  schema.literal('relationship'),
]);

export const nodeBaseDataSchema = schema.object({
  id: schema.string(),
  label: schema.maybe(schema.string()),
  icon: schema.maybe(schema.string()),
});

export const entityNodeDataSchema = schema.allOf([
  nodeBaseDataSchema,
  schema.object({
    color: nodeColorSchema,
    kind: schema.literal('entity'),
    tag: schema.maybe(schema.string()),
    count: schema.maybe(schema.number()),
    ips: schema.maybe(schema.arrayOf(schema.string(), { maxSize: IPS_MAX_SIZE })),
    countryCodes: schema.maybe(
      schema.arrayOf(schema.string(), { maxSize: COUNTRY_CODES_MAX_SIZE })
    ),
    // Risk score range across the entities this node represents. A node can stand for
    // several entities (grouped by type/sub-type), so the spread is reported rather than
    // a single value; for a single-entity node min === max. Omitted when no entity
    // behind the node has a score.
    riskScore: schema.maybe(
      schema.object({
        min: schema.number(),
        max: schema.number(),
      })
    ),
    // Asset criticality distribution across the entities this node represents: `level` is
    // the raw entity-store level (e.g. "extreme_impact"), `count` is how many of the node's
    // entities carry it. Entries are ordered most to least severe. Raw levels rather than
    // display labels: criticality labels are i18n'd by the consumer (see
    // `CRITICALITY_LEVEL_TITLE` in security_solution), so translation stays client-side.
    // Omitted when no entity behind the node has a criticality.
    assetCriticality: schema.maybe(
      schema.arrayOf(
        schema.object({
          level: schema.string(),
          count: schema.number(),
        }),
        { maxSize: ASSET_CRITICALITY_LEVELS_MAX_SIZE }
      )
    ),
    documentsData: schema.maybe(
      schema.arrayOf(nodeDocumentDataSchema, { maxSize: DOCUMENTS_DATA_MAX_SIZE })
    ),
  }),
]);

export const connectorGroupNodeDataSchema = schema.allOf([
  nodeBaseDataSchema,
  schema.object({
    kind: schema.literal('connectorGroup'),
  }),
]);

export const eventNodeDataSchema = schema.allOf([
  nodeBaseDataSchema,
  schema.object({
    kind: schema.literal('event'),
    parentId: schema.maybe(schema.string()),
    color: nodeColorSchema,
    ips: schema.maybe(schema.arrayOf(schema.string(), { maxSize: IPS_MAX_SIZE })),
    count: schema.maybe(schema.number()),
    uniqueEventsCount: schema.maybe(schema.number()),
    uniqueAlertsCount: schema.maybe(schema.number()),
    countryCodes: schema.maybe(
      schema.arrayOf(schema.string(), { maxSize: COUNTRY_CODES_MAX_SIZE })
    ),
    documentsData: schema.maybe(
      schema.arrayOf(nodeDocumentDataSchema, { maxSize: DOCUMENTS_DATA_MAX_SIZE })
    ),
  }),
]);

export const relationshipNodeDataSchema = schema.allOf([
  nodeBaseDataSchema,
  schema.object({
    kind: schema.literal('relationship'),
    parentId: schema.maybe(schema.string()),
  }),
]);

export const edgeDataSchema = schema.object({
  id: schema.string(),
  source: schema.string(),
  target: schema.string(),
  color: edgeColorSchema,
  type: schema.maybe(schema.oneOf([schema.literal('solid'), schema.literal('dashed')])),
});
