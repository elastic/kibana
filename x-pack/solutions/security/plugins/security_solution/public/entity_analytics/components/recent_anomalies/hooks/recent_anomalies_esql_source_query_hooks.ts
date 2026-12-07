/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EntityStoreEuidApi } from '@kbn/entity-store/public';
import { useEntityStoreEuidApi } from '@kbn/entity-store/public';

import { ML_ANOMALIES_SHARED_INDEX } from '@kbn/security-solution-entity-analytics-common';
import { useResolvedLatestEntitiesIndexName } from '../../../../common/hooks/use_resolved_latest_entities_index_name';
import { useIntervalForHeatmap } from '../anomaly_heatmap_interval';
import type { AnomalyBand } from '../anomaly_bands';
import { getHiddenBandsFilters } from '../hidden_bands_filter';
import { getEntityIdsFilter } from '../entity_ids_filter';
import { getJobIdsFilter } from '../job_ids_filter';

export type ViewByMode = 'entity' | 'jobId';

/**
 * Base filter for ML anomaly records, matching the `result_type`/`is_interim`/
 * `record_score` constraints the anomaly overview and summary APIs apply
 * so this panel doesn't surface interim or sub-threshold records those APIs wouldn't.
 */
const BASE_RECORD_FILTER = `| WHERE result_type == "record" AND is_interim == false AND record_score >= 1`;

/**
 * Time-range filter applied inside the query text via ?_tstart/?_tend named
 * params (populated by the esql search when given a `kibanaQueryContext.timeRange`) instead of the
 * request-level `filter` DSL. A request-level filter that matches no data
 * makes the FROM pattern resolve to zero indices, which trips an
 * Elasticsearch bug in LOOKUP JOIN lookup-index resolution and fails the
 * query with a misleading "Lookup Join requires a single lookup mode index"
 * error instead of returning an empty result (elastic/kibana#277613).
 */
const TIME_RANGE_FILTER = `| WHERE @timestamp >= ?_tstart AND @timestamp <= ?_tend`;

const ANOMALY_ENTITY_TYPES = ['user', 'host', 'service'] as const;

/** The entity name field (e.g. user.name) used as the display name for each entity type. */
const ENTITY_NAME_FIELD: Record<(typeof ANOMALY_ENTITY_TYPES)[number], string> = {
  user: 'user.name',
  host: 'host.name',
  service: 'service.name',
};

/**
 * EUID evaluation block for ES|QL queries on ML anomaly records.
 * Uses the entity store EUID helpers to compute typed EUIDs (e.g. "user:alice@okta", "host:server1")
 * that match the entity store's EUID format for accurate LOOKUP JOIN matching.
 *
 * Also computes:
 * - entity_type: "user" | "host" | "service" (based on which EUID matched)
 * - entity_name: the display name from the winning entity type's name field
 */
const getEuidEvaluationBlock = ({ euid, getBuiltInEntityDefinition }: EntityStoreEuidApi) => {
  const parts: string[] = [];

  for (const entityType of ANOMALY_ENTITY_TYPES) {
    const fieldEvals = euid.esql.getFieldEvaluations(getBuiltInEntityDefinition(entityType));
    if (fieldEvals) {
      parts.push(`| EVAL ${fieldEvals}`);
    }
    parts.push(
      `| EVAL ${euid.esql.getEuidEvaluation(
        getBuiltInEntityDefinition(entityType),
        `${entityType}_euid`
      )}`
    );
  }

  parts.push(
    `| EVAL entity_id = COALESCE(${ANOMALY_ENTITY_TYPES.map((t) => `${t}_euid`).join(', ')})`
  );

  // `*_euid IS NOT NULL` was sometimes reporting false even when `*_euid` was a non-empty string;
  // So using `LENGTH(...) > 0` instead.
  const typedEuidNonEmpty = (t: (typeof ANOMALY_ENTITY_TYPES)[number]) =>
    `LENGTH(TO_STRING(${t}_euid)) > 0`;

  const entityTypeCases = ANOMALY_ENTITY_TYPES.map((t) => `${typedEuidNonEmpty(t)}, "${t}"`).join(
    ', '
  );
  parts.push(`| EVAL entity_type = CASE(${entityTypeCases}, NULL)`);

  const entityNameCases = ANOMALY_ENTITY_TYPES.map(
    (t) => `${typedEuidNonEmpty(t)}, ${ENTITY_NAME_FIELD[t]}`
  ).join(', ');
  parts.push(`| EVAL entity_name = CASE(${entityNameCases}, NULL)`);

  return `\n    ${parts.join('\n    ')}`;
};

/**
 * LOOKUP JOIN block that joins ML anomaly records with the entity store.
 * Requires entity_id to be computed first via getEuidEvaluationBlock().
 * Uses the entity store's entity.id field (EUID format).
 * Optionally filters by watchlist when watchlistId is provided.
 */
const getEntityStoreJoinBlock = (entitiesIndexName: string, watchlistId?: string) => {
  // Filter ensures only entities that exist in the entity store are shown.
  // For watchlists, the watchlist filter implicitly achieves this.
  const entityFilter = watchlistId
    ? `| WHERE MV_CONTAINS(entity.attributes.watchlists, "${watchlistId}")`
    : `| WHERE entity.name IS NOT NULL`;

  return `
    | EVAL entity.id = entity_id
    | RENAME @timestamp AS event_timestamp
    | LOOKUP JOIN ${entitiesIndexName} ON entity.id
    | RENAME event_timestamp AS @timestamp
    ${entityFilter}`;
};

interface EsqlSourceParams {
  anomalyBands: AnomalyBand[];
  viewBy: ViewByMode;
  watchlistId?: string;
  spaceId?: string;
  /**
   * Entity IDs (EUIDs) the global search bar filter resolved to, used to
   * constrain anomalies to matching entities. `undefined` means no active
   * filter (leave unconstrained).
   */
  entityIds?: string[];
  /**
   * Job IDs of the security ML jobs used to constrain anomalies to the same jobs the
   * anomaly overview/summary APIs query. `undefined` means not yet resolved
   * (leave unconstrained until the calling hook is ready).
   */
  jobIds?: string[];
}

export const useRecentAnomaliesTopRowsEsqlSource = ({
  anomalyBands,
  rowsLimit,
  viewBy,
  watchlistId,
  spaceId,
  entityIds,
  jobIds,
}: EsqlSourceParams & { rowsLimit: number }): string | undefined => {
  const euidApi = useEntityStoreEuidApi();
  // LOOKUP JOIN needs the live concrete index name; on un-migrated deployments
  // that is still the legacy `.entities.v2.latest.security_{space}` index.
  const { data: resolvedIndex } = useResolvedLatestEntitiesIndexName(spaceId);
  const entitiesIndexName = resolvedIndex?.indexName;

  if (!euidApi || !spaceId || !entitiesIndexName) return undefined;

  if (viewBy === 'jobId') {
    return `SET unmapped_fields="nullify";
    FROM ${ML_ANOMALIES_SHARED_INDEX}
    ${BASE_RECORD_FILTER}
    ${TIME_RANGE_FILTER}
    ${getJobIdsFilter(jobIds)}
    ${getEuidEvaluationBlock(euidApi)}
    | WHERE entity_id IS NOT NULL
    ${getEntityIdsFilter(entityIds)}
    ${getEntityStoreJoinBlock(entitiesIndexName, watchlistId)}
    ${getHiddenBandsFilters(anomalyBands)}
    | STATS max_record_score = MAX(record_score) BY job_id
    | SORT max_record_score DESC
    | KEEP job_id
    | LIMIT ${rowsLimit}`;
  }

  // Entity mode
  return `SET unmapped_fields="nullify";
    FROM ${ML_ANOMALIES_SHARED_INDEX}
    ${BASE_RECORD_FILTER}
    ${TIME_RANGE_FILTER}
    ${getJobIdsFilter(jobIds)}
    ${getEuidEvaluationBlock(euidApi)}
    | WHERE entity_id IS NOT NULL
    ${getEntityIdsFilter(entityIds)}
    ${getEntityStoreJoinBlock(entitiesIndexName, watchlistId)}
    ${getHiddenBandsFilters(anomalyBands)}
    | STATS max_record_score = MAX(record_score), entity_name = VALUES(entity_name), entity_type = VALUES(entity_type) BY entity_id
    | EVAL entity_name = MV_FIRST(entity_name), entity_type = MV_FIRST(entity_type)
    | SORT max_record_score DESC
    | KEEP entity_id, entity_name, entity_type
    | LIMIT ${rowsLimit}`;
};

export const useRecentAnomaliesDataEsqlSource = ({
  anomalyBands,
  rowLabels,
  viewBy,
  watchlistId,
  spaceId,
  entityIds,
  jobIds,
  timeRange,
}: EsqlSourceParams & { rowLabels?: string[]; timeRange?: { from: string; to: string } }) => {
  const euidApi = useEntityStoreEuidApi();
  const interval = useIntervalForHeatmap(timeRange);
  const { data: resolvedIndex } = useResolvedLatestEntitiesIndexName(spaceId);
  const entitiesIndexName = resolvedIndex?.indexName;

  if (!euidApi || !spaceId || !rowLabels || !entitiesIndexName) return undefined;
  const formattedLabels = rowLabels.map((each) => `"${each}"`).join(', ');

  if (viewBy === 'jobId') {
    return `SET unmapped_fields="nullify";
    FROM ${ML_ANOMALIES_SHARED_INDEX}
    ${BASE_RECORD_FILTER} AND job_id IN (${formattedLabels})
    ${TIME_RANGE_FILTER}
    ${getEuidEvaluationBlock(euidApi)}
    | WHERE entity_id IS NOT NULL
    ${getEntityIdsFilter(entityIds)}
    ${getEntityStoreJoinBlock(entitiesIndexName, watchlistId)}
    ${getHiddenBandsFilters(anomalyBands)}
    | EVAL job_id_to_record_score = CONCAT(job_id, " : ", TO_STRING(record_score))
    | STATS job_id_to_record_score = VALUES(job_id_to_record_score) BY @timestamp = BUCKET(@timestamp, ${interval}h)
    | MV_EXPAND job_id_to_record_score
    | DISSECT job_id_to_record_score """%{job_id} : %{record_score}"""
    | EVAL record_score = TO_DOUBLE(record_score)
    | KEEP @timestamp, job_id, record_score
    | STATS record_score = MAX(record_score) BY @timestamp, job_id
    | SORT record_score DESC
`;
  }

  // Entity mode
  return `SET unmapped_fields="nullify";
    FROM ${ML_ANOMALIES_SHARED_INDEX}
    ${BASE_RECORD_FILTER}
    ${TIME_RANGE_FILTER}
    ${getJobIdsFilter(jobIds)}
    ${getEuidEvaluationBlock(euidApi)}
    | WHERE entity_id IN (${formattedLabels})
    ${getEntityStoreJoinBlock(entitiesIndexName, watchlistId)}
    ${getHiddenBandsFilters(anomalyBands)}
    | EVAL entity_id_to_record_score = CONCAT(entity_id, " : ", TO_STRING(record_score))
    | STATS entity_id_to_record_score = VALUES(entity_id_to_record_score) BY @timestamp = BUCKET(@timestamp, ${interval}h)
    | MV_EXPAND entity_id_to_record_score
    | DISSECT entity_id_to_record_score """%{entity_id} : %{record_score}"""
    | EVAL record_score = TO_DOUBLE(record_score)
    | KEEP @timestamp, entity_id, record_score
    | STATS record_score = MAX(record_score) BY @timestamp, entity_id
    | SORT record_score DESC
`;
};
