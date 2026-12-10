/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  MappingRuntimeFields,
  QueryDslQueryContainer,
} from '@elastic/elasticsearch/lib/api/types';

import { euid, getBuiltInEntityDefinition } from '@kbn/entity-store/common/euid_helpers';
import { ALERT_ENTITY_ID } from '../../../../common/field_maps/field_names';
import type { EntityType } from '../../../../common/search_strategy';
import { DEFAULT_ALERT_SAMPLE_SIZE, MAX_INPUTS_COUNT, RIEMANN_ZETA_S_VALUE } from './constants';
import { assertValidEsqlSourceIndex } from './validate_esql_source_index';
import { assertEsqlInterpolatableIds, escapeEsqlStringLiteral } from './esql_literals';
import { getFindingRowsESQL, type FindingRiskScope } from './finding_risk';

// Ranks risk inputs by their numeric score and returns the input strings. Ranking the
// strings themselves sorts them as text, which puts a score of 100 below 21 and 9 above 80.
const RISK_INPUTS_TOP = `TOP(risk_score, ${MAX_INPUTS_COUNT}, "desc", input)`;

export const buildEuidRuntimeMappingWithStoredFieldFastPath = (
  entityType: EntityType
): { type: 'keyword'; script: { source: string } } => {
  // Store membership is enforced separately, by `inStoreScores` in the maintainer's score_base_entities step.
  const evalScript = euid.painless.getEuidEvaluationForSearch(
    getBuiltInEntityDefinition(entityType)
  );
  const typePrefix = `${entityType}:`;

  // An alert can name more than one entity of a type (two users, for instance). Emit every stamped
  // ID of the type, so the composite aggregation makes a bucket for each, and derive the ID from the
  // alert's fields only when it has none stamped.
  const source = [
    `String ___euid_rt_eval(def doc) { ${evalScript} }`,
    `boolean ___stamped = false;`,
    `if (doc.containsKey('${ALERT_ENTITY_ID}') && doc['${ALERT_ENTITY_ID}'].size() > 0) {`,
    `  for (def __id : doc['${ALERT_ENTITY_ID}']) {`,
    `    if (__id != null && __id.startsWith('${typePrefix}')) { emit(__id); ___stamped = true; }`,
    `  }`,
    `}`,
    `if (!___stamped) { String ___euid = ___euid_rt_eval(doc); if (___euid != null) { emit(___euid); } }`,
  ].join(' ');

  return { type: 'keyword', script: { source } };
};

/**
 * Builds a composite aggregation that paginates by entity_id (EUID).
 * Uses a Painless runtime mapping that first checks the pre-stamped
 * `kibana.alert.entity.id` field (fast path) and falls back to full
 * derivation for alerts without it.
 * Returns bounds (first and last EUID on the page) that are passed to getBaseScoreESQL().
 */
export const getEuidCompositeQuery = (
  entityType: EntityType,
  filter: QueryDslQueryContainer[],
  params: {
    index: string;
    pageSize: number;
    afterKey?: Record<string, string>;
    runtimeMappings?: MappingRuntimeFields;
  }
) => {
  const runtimeMapping = buildEuidRuntimeMappingWithStoredFieldFastPath(entityType);

  return {
    index: params.index,
    size: 0,
    // The target is a single space's alerts index, which doesn't exist until a detection rule has
    // run in that space at least once. Without this, that case throws `index_not_found_exception`
    // instead of yielding the empty result an index with genuinely no alerts would produce.
    ignore_unavailable: true,
    runtime_mappings: { ...params.runtimeMappings, entity_id: runtimeMapping },
    query: filter.length > 0 ? { bool: { filter } } : { match_all: {} },
    aggs: {
      by_entity_id: {
        composite: {
          size: params.pageSize,
          sources: [{ entity_id: { terms: { field: 'entity_id' } } }],
          ...(params.afterKey !== undefined ? { after: params.afterKey } : {}),
        },
      },
    },
  };
};

export interface EuidCompositeAggregation {
  buckets: Array<{ key: Record<string, string> }>;
  after_key?: Record<string, string>;
}

/**
 * Selects the alerts that resolve to an entity of this type, and gives each one row per entity of
 * the type it names.
 *
 * An alert stamps at most one EUID per entity it names, so it can stamp two users (the requester
 * of an AI tool and the local OS user). `MV_EXPAND` makes a row for each stamped value and the rows
 * of other types are dropped, so every user the alert names is scored, in whatever order the
 * keyword doc values come back. An alert with none of the type stamped keeps the ID derived from
 * its fields, on a single row. An alert with a stamp of the type is kept even when its fields alone
 * wouldn't derive an ID, such as an alert built from a session summary.
 */
const buildStampedEuidClauses = (
  entityType: EntityType,
  containsIdFilter: string
): { alertsWithEuidClause: string; storedEuidClause: string } => {
  const f = ALERT_ENTITY_ID;
  const prefix = `${entityType}:`;
  const hasStamp = `CONCAT("|", COALESCE(MV_CONCAT(${f}, "|"), "")) LIKE "*|${prefix}*"`;
  return {
    alertsWithEuidClause: [
      '| WHERE kibana.alert.risk_score IS NOT NULL',
      `| EVAL has_stamp = ${hasStamp}`,
      `| WHERE has_stamp OR (${containsIdFilter})`,
    ].join('\n    '),
    storedEuidClause: [
      `| EVAL stamped_ids = ${f}`,
      '| MV_EXPAND stamped_ids',
      `| EVAL entity_id = CASE(STARTS_WITH(stamped_ids, "${prefix}"), stamped_ids, NOT has_stamp AND (stamped_ids IS NULL OR stamped_ids == MV_FIRST(${f})), entity_id)`,
      '| WHERE entity_id IS NOT NULL',
    ].join('\n    '),
  };
};

/**
 * The rows base scoring ranks, each giving its entity_id, restricted to a range of entity IDs: the alerts of
 * the type, and with findings on, the findings' rows in a union with them. `hasTimeColumn` says the rows
 * already have the `time` column, which the union gives them.
 */
const getBaseSourceRows = ({
  entityType,
  index,
  rangeClause,
  findingScope,
}: {
  entityType: EntityType;
  index: string;
  rangeClause: string;
  findingScope?: FindingRiskScope;
}): { rows: string; hasTimeColumn: boolean } => {
  // `index` derives from the user-writable dataViewId; reject anything that could break
  // out of the FROM clause before interpolating it.
  assertValidEsqlSourceIndex(index);

  const definition = getBuiltInEntityDefinition(entityType);
  const containsIdFilter = euid.esql.getEuidDocumentsContainsIdFilter(definition);
  const fieldEvals = euid.esql.getFieldEvaluations(definition);
  const fieldEvalsClause = fieldEvals ? `| EVAL ${fieldEvals}` : '';
  // Same `entity.source` derivation the entity store uses, so alert and entity sources line up.
  const alertSourceEvalClause = fieldEvals?.includes('entity.source')
    ? '| EVAL alert_sources = COALESCE(entity.source, "unknown")'
    : '| EVAL alert_sources = "unknown"';
  const euidEvalClause = `| EVAL ${euid.esql.getEuidEvaluation(definition, 'entity_id', {
    withTypeId: true,
  })}`;
  const { alertsWithEuidClause, storedEuidClause } = buildStampedEuidClauses(
    entityType,
    containsIdFilter
  );

  // Filter on entity_id (computed from cheap field evals) BEFORE the
  // CONCAT/base64 builders run, so non-matching alerts skip the per-row
  // string-allocation work.
  const alertRows = `FROM ${index} METADATA _index
    ${alertsWithEuidClause}
    ${fieldEvalsClause}
    ${alertSourceEvalClause}
    ${euidEvalClause}
    ${storedEuidClause}
    | WHERE ${rangeClause}`;
  if (!findingScope) return { rows: alertRows, hasTimeColumn: false };

  const findingRows = getFindingRowsESQL({
    scope: findingScope,
    fieldEvalsClause,
    euidEvalClause,
    containsIdFilter,
    extraFilter: rangeClause,
  });
  if (findingScope.findingsOnly) return { rows: findingRows, hasTimeColumn: true };
  return {
    rows: `FROM (${alertRows}
    | RENAME @timestamp as time
    | KEEP entity_id, time, _index, kibana.alert.risk_score, kibana.alert.rule.name,
           kibana.alert.rule.uuid, kibana.alert.uuid, event.kind, alert_sources), (${findingRows})`,
    hasTimeColumn: true,
  };
};

/**
 * Returns an ES|QL query that:
 * 1. Filters documents where the entity has an identifiable EUID
 * 2. Uses the entity store EUID evaluation logic to compute entity_id
 * 3. Filters to the EUID page bounds: WHERE entity_id > lower AND entity_id <= upper
 * 4. STATs alert_count, scores (MV_PSERIES_WEIGHTED_SUM), risk_inputs, source_alert_counts BY entity_id.
 *    Each `source_alert_counts` value is `<alert count>:<source>`, so the counts are exact per source.
 *
 * Column order: [alert_count, scores, risk_inputs, source_alert_counts, entity_id].
 * `parseEsqlBaseScoreRow` reads the row by position.
 */
export const getBaseScoreESQL = (
  entityType: EntityType,
  bounds: { lower?: string; upper?: string },
  sampleSize: number,
  pageSize: number,
  index: string,
  findingScope?: FindingRiskScope
): string => {
  if (!bounds.lower && !bounds.upper) {
    throw new Error('Either lower or upper bound must be provided for EUID pagination');
  }

  // Bounds come from composite-agg bucket keys derived from alert fields
  // (host.id, user.name, ...) and may contain quotes, backslashes, or
  // unsupported control characters. Validate + escape before interpolating
  // into the double-quoted ES|QL literal — same pattern as
  // getResolutionScoreESQLByIds.
  const boundsToValidate = [bounds.lower, bounds.upper].filter(
    (value): value is string => value !== undefined
  );
  assertEsqlInterpolatableIds(boundsToValidate);

  const lower = bounds.lower ? `entity_id > "${escapeEsqlStringLiteral(bounds.lower)}"` : undefined;
  const upper = bounds.upper
    ? `entity_id <= "${escapeEsqlStringLiteral(bounds.upper)}"`
    : undefined;
  const rangeClause = [lower, upper].filter(Boolean).join(' AND ');
  const { rows, hasTimeColumn } = getBaseSourceRows({
    entityType,
    index,
    rangeClause,
    findingScope,
  });

  const query = /* esql */ `
  SET unmapped_fields="nullify";
  ${rows}
    | INLINE STATS alerts_per_source = COUNT(*) BY entity_id, alert_sources
    | EVAL source_alert_count = CONCAT(TO_STRING(alerts_per_source), ":", alert_sources)
    | RENAME kibana.alert.risk_score as risk_score,
             kibana.alert.rule.name as rule_name,
             kibana.alert.rule.uuid as rule_id,
             kibana.alert.uuid as alert_id,
             event.kind as category${hasTimeColumn ? '' : ',\n             @timestamp as time'}
    | EVAL rule_name_b64 = TO_BASE64(rule_name),
           category_b64 = TO_BASE64(category)
    | EVAL input = CONCAT(""" {"risk_score": """", risk_score::keyword, """", "time": """", time::keyword, """", "index": """", _index, """", "rule_name_b64": """", rule_name_b64, """\", "category_b64": """", category_b64, """\", "id": \"""", alert_id, """\" } """)
    | STATS
        alert_count = count(risk_score),
        scores = MV_PSERIES_WEIGHTED_SUM(TOP(risk_score, ${
          sampleSize ?? DEFAULT_ALERT_SAMPLE_SIZE
        }, "desc"), ${RIEMANN_ZETA_S_VALUE}),
        risk_inputs = ${RISK_INPUTS_TOP},
        source_alert_counts = VALUES(source_alert_count)
        BY entity_id
    | SORT scores DESC
    | LIMIT ${pageSize}
  `;

  return query;
};

/**
 * One page of entity IDs when findings are a source, which the composite aggregation over the alerts
 * can't see: the distinct IDs of the combined rows after the cursor, in order. The last one is the page's
 * upper bound and the next page's cursor.
 */
export const getBaseEuidPageESQL = (
  entityType: EntityType,
  after: string | undefined,
  pageSize: number,
  index: string,
  findingScope: FindingRiskScope
): string => {
  if (after !== undefined) assertEsqlInterpolatableIds([after]);
  const { rows } = getBaseSourceRows({
    entityType,
    index,
    rangeClause: after !== undefined ? `entity_id > "${escapeEsqlStringLiteral(after)}"` : 'true',
    findingScope,
  });
  return `
  SET unmapped_fields="nullify";
  ${rows}
    | STATS rows = COUNT(*) BY entity_id
    | SORT entity_id ASC
    | LIMIT ${pageSize}
  `;
};

/** Extends the base score query with a join of each page entity to its entity store document. */
export const getBaseScoreWithStoreJoinESQL = (
  entityType: EntityType,
  bounds: { lower?: string; upper?: string },
  sampleSize: number,
  pageSize: number,
  index: string,
  entityStoreIndex: string,
  findingScope?: FindingRiskScope
): string =>
  appendStoreJoin(
    getBaseScoreESQL(entityType, bounds, sampleSize, pageSize, index, findingScope),
    entityStoreIndex,
    'entity_id',
    BASE_SCORE_ROW_COLUMNS
  );

/** The join follows the page `LIMIT`, so it looks up one page of entities and not every alert group. */
function appendStoreJoin(
  query: string,
  entityStoreIndex: string,
  groupKey: string,
  columns: readonly string[]
): string {
  assertValidEsqlSourceIndex(entityStoreIndex);

  return `${query.trimEnd()}
    | RENAME ${groupKey} AS entity.id
    | LOOKUP JOIN ${entityStoreIndex} ON entity.id
    | KEEP ${columns.join(', ')}
  `;
}

/**
 * The join does not report whether it found a match. If this column is empty, the entity has no
 * store document. The alert timestamp is gone before the join, so this column can only come from
 * the store.
 */
export const STORE_PRESENCE_FIELD = '@timestamp';

const STORE_JOIN_FIELDS = [
  STORE_PRESENCE_FIELD,
  'asset.criticality',
  'entity.attributes.watchlists',
] as const;

export const BASE_SCORE_ROW_COLUMNS = [
  'alert_count',
  'scores',
  'risk_inputs',
  'source_alert_counts',
  'entity.id',
  ...STORE_JOIN_FIELDS,
] as const;

export const RESOLUTION_SCORE_ROW_COLUMNS = [
  'alert_count',
  'scores',
  'risk_inputs',
  'contributing_entities_raw',
  'entity.id',
  ...STORE_JOIN_FIELDS,
  // This column should always be empty, because a target never points to another target. It is
  // read anyway in case that ever happens.
  'entity.relationships.resolution.resolved_to',
] as const;

export const getResolutionCompositeQuery = (
  entityType: EntityType,
  index: string,
  pageSize: number,
  afterKey?: Record<string, string>,
  targetEntityIds?: string[]
) => ({
  index,
  size: 0,
  query: targetEntityIds
    ? { terms: { resolution_target_id: targetEntityIds } }
    : {
        bool: {
          filter: [
            { term: { relationship_type: 'entity.relationships.resolution.resolved_to' } },
            // The lookup index holds every entity type's targets. Without this, each type also
            // pages through the others' targets, scoring alerts that can never match them.
            { prefix: { resolution_target_id: `${entityType}:` } },
          ],
        },
      },
  aggs: {
    by_resolution_target: {
      composite: {
        size: pageSize,
        sources: [{ resolution_target_id: { terms: { field: 'resolution_target_id' } } }],
        ...(afterKey ? { after: afterKey } : {}),
      },
    },
  },
});

/**
 * Resolution scoring filtered by an explicit `resolution_target_id IN (...)` list.
 *
 * `COALESCE(resolution_target_id, entity_id)` after the LOOKUP JOIN routes
 * alerts on resolution targets that aren't themselves iterated by the entity
 * store (so they have no lookup row) to their own EUID — keeping their alerts
 * attributed to the requested target. `relationship_type` defaults to "self"
 * on the same path; `parseEsqlResolutionScoreRow` drops "self" entries from
 * `related_entities`.
 */
export const getResolutionScoreESQLByIds = (
  entityType: EntityType,
  resolutionTargetIds: string[],
  sampleSize: number,
  pageSize: number,
  alertsIndex: string,
  lookupIndex: string
): string => {
  if (resolutionTargetIds.length === 0) {
    throw new Error('At least one resolution target ID must be provided for resolution scoring');
  }

  assertEsqlInterpolatableIds(resolutionTargetIds);

  const idsClause = resolutionTargetIds.map((id) => `"${escapeEsqlStringLiteral(id)}"`).join(', ');

  return buildResolutionScoreESQL({
    entityType,
    membershipClause: [
      '| EVAL resolution_target_id = COALESCE(resolution_target_id, entity_id),',
      '       relationship_type = COALESCE(relationship_type, "self")',
      `| WHERE resolution_target_id IN (${idsClause})`,
    ].join('\n    '),
    sampleSize,
    pageSize,
    alertsIndex,
    lookupIndex,
  });
};

/**
 * Resolution scoring for one page of resolution targets, selected by the page's sorted bounds
 * `(lower, upper]` instead of an ID list.
 *
 * ES|QL evaluates `IN (<literals>)` on a computed column by comparing every row against every
 * literal, which at 10k targets and ~1M alerts takes minutes of CPU per page. A range costs the
 * same per row whatever the page size. It relies on Phase 0 writing a lookup row for every
 * resolution target as well as for every alias, so keeping only joined rows keeps exactly the
 * group members and drops entities that are in no resolution group, even when their own ID falls
 * inside the range.
 *
 * Only rows written by this run count. The lookup index is pruned after scoring, so the previous
 * run's rows are still there: a target whose aliases have all moved elsewhere keeps its old row,
 * and without the run filter it would be scored again as a group of one, taking a slot under the
 * page's LIMIT from a current group.
 */
export const getResolutionScoreESQLByRange = (
  entityType: EntityType,
  bounds: { lower?: string; upper: string },
  calculationRunId: string,
  sampleSize: number,
  pageSize: number,
  alertsIndex: string,
  lookupIndex: string,
  findingScope?: FindingRiskScope
): string => {
  assertEsqlInterpolatableIds(
    [bounds.lower, bounds.upper, calculationRunId].filter(
      (value): value is string => value !== undefined
    )
  );

  const rangeClause = [
    bounds.lower ? `resolution_target_id > "${escapeEsqlStringLiteral(bounds.lower)}"` : undefined,
    `resolution_target_id <= "${escapeEsqlStringLiteral(bounds.upper)}"`,
  ]
    .filter(Boolean)
    .join(' AND ');

  return buildResolutionScoreESQL({
    entityType,
    findingScope,
    // Alerts with no lookup row have a null run ID after the join, so this also drops them.
    membershipClause: `| WHERE calculation_run_id == "${escapeEsqlStringLiteral(
      calculationRunId
    )}" AND ${rangeClause}`,
    sampleSize,
    pageSize,
    alertsIndex,
    lookupIndex,
  });
};

export const getResolutionScoreWithTargetJoinESQLByIds = (
  entityType: EntityType,
  resolutionTargetIds: string[],
  sampleSize: number,
  pageSize: number,
  alertsIndex: string,
  lookupIndex: string,
  entityStoreIndex: string
): string =>
  appendStoreJoin(
    getResolutionScoreESQLByIds(
      entityType,
      resolutionTargetIds,
      sampleSize,
      pageSize,
      alertsIndex,
      lookupIndex
    ),
    entityStoreIndex,
    'resolution_target_id',
    RESOLUTION_SCORE_ROW_COLUMNS
  );

export const getResolutionScoreWithTargetJoinESQLByRange = (
  entityType: EntityType,
  bounds: { lower?: string; upper: string },
  calculationRunId: string,
  sampleSize: number,
  pageSize: number,
  alertsIndex: string,
  lookupIndex: string,
  entityStoreIndex: string,
  findingScope?: FindingRiskScope
): string =>
  appendStoreJoin(
    getResolutionScoreESQLByRange(
      entityType,
      bounds,
      calculationRunId,
      sampleSize,
      pageSize,
      alertsIndex,
      lookupIndex,
      findingScope
    ),
    entityStoreIndex,
    'resolution_target_id',
    RESOLUTION_SCORE_ROW_COLUMNS
  );

const buildResolutionScoreESQL = ({
  entityType,
  membershipClause,
  findingScope,
  sampleSize,
  pageSize,
  alertsIndex,
  lookupIndex,
}: {
  entityType: EntityType;
  /** Filters joined alert rows down to the page's resolution groups. */
  membershipClause: string;
  findingScope?: FindingRiskScope;
  sampleSize: number;
  pageSize: number;
  alertsIndex: string;
  lookupIndex: string;
}): string => {
  // `alertsIndex` derives from the user-writable dataViewId; reject anything that could
  // break out of the FROM clause before interpolating it. (`lookupIndex` is engine-owned.)
  assertValidEsqlSourceIndex(alertsIndex);

  const definition = getBuiltInEntityDefinition(entityType);
  const containsIdFilter = euid.esql.getEuidDocumentsContainsIdFilter(definition);
  const fieldEvals = euid.esql.getFieldEvaluations(definition);
  const fieldEvalsClause = fieldEvals ? `| EVAL ${fieldEvals}` : '';
  const euidEvalClause = `| EVAL ${euid.esql.getEuidEvaluation(definition, 'entity_id', {
    withTypeId: true,
  })}`;

  const { alertsWithEuidClause, storedEuidClause } = buildStampedEuidClauses(
    entityType,
    containsIdFilter
  );

  // Compute entity_id (cheap), then override with the pre-stamped field when present,
  // then LOOKUP JOIN to recover resolution_target_id, then filter on resolution_target_id
  // BEFORE the CONCAT/base64 builders run so per-row string-allocation work only
  // happens for alerts that belong to the page's groups.
  // The alert timestamp is renamed before the join because lookup rows have their own
  // @timestamp, which would otherwise replace the alert's (and null it on unmatched rows).
  const nativeRows = `FROM ${alertsIndex} METADATA _index
    ${alertsWithEuidClause}
    ${fieldEvalsClause}
    ${euidEvalClause}
    ${storedEuidClause}
    | RENAME @timestamp as time
    | KEEP entity_id, time, _index, kibana.alert.risk_score, kibana.alert.rule.name,
           kibana.alert.rule.uuid, kibana.alert.uuid, event.kind`;
  const findingRows = findingScope
    ? getFindingRowsESQL({
        scope: findingScope,
        fieldEvalsClause,
        euidEvalClause,
        containsIdFilter,
      })
    : undefined;
  const source = findingRows
    ? findingScope?.findingsOnly
      ? findingRows
      : `FROM (${nativeRows}), (${findingRows})`
    : nativeRows;
  const query = /* esql */ `
  SET unmapped_fields="nullify";
  ${source}
    | LOOKUP JOIN ${lookupIndex} ON entity_id
    ${membershipClause}
    | RENAME kibana.alert.risk_score as risk_score,
             kibana.alert.rule.name as rule_name,
             kibana.alert.rule.uuid as rule_id,
             kibana.alert.uuid as alert_id,
             event.kind as category
    | EVAL rule_name_b64 = TO_BASE64(rule_name),
           category_b64 = TO_BASE64(category)
    | EVAL input = CONCAT(""" {"risk_score": """", risk_score::keyword, """", "time": """", time::keyword, """", "index": """", _index, """", "rule_name_b64": """", rule_name_b64, """\", "category_b64": """", category_b64, """\", "id": \"""", alert_id, """\" } """)
    | EVAL entity_with_rel = CONCAT(entity_id, "|", relationship_type)
    | STATS
        alert_count = count(risk_score),
        scores = MV_PSERIES_WEIGHTED_SUM(TOP(risk_score, ${
          sampleSize ?? DEFAULT_ALERT_SAMPLE_SIZE
        }, "desc"), ${RIEMANN_ZETA_S_VALUE}),
        risk_inputs = ${RISK_INPUTS_TOP},
        contributing_entities_raw = VALUES(entity_with_rel)
        BY resolution_target_id
    | SORT scores DESC
    | LIMIT ${pageSize}
  `;

  return query;
};
