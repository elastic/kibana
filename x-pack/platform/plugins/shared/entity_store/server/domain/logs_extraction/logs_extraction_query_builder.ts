/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ESQLSearchResponse } from '@kbn/es-types';
import type { Condition } from '@kbn/streamlang';
import { entityStoreConditionToESQL as conditionToESQL } from '../../../common/esql/condition_to_esql';
import { HASH_ALG } from '../../../common/domain/euid';
import { ENGINE_METADATA_EXTRACTION_CONTENT_HASH_FIELD } from '../../../common/domain/entity_content_hash';
import { getUnmappedLatestFieldPlaceholders } from '../../../common/domain/latest_index_added_fields';
import { recentData } from '../../../common/domain/definitions/esql';
import { esqlIsNotNullOrEmpty } from '../../../common/esql/strings';
import {
  type EntityDefinition,
  type EntityField,
  type EntityType,
  type GatedEntityDefinition,
  type ManagedEntityDefinition,
} from '../../../common/domain/definitions/entity_schema';
import { getEuidEsqlEvaluation, getFieldEvaluationsEsql } from '../../../common/domain/euid/esql';
import {
  STORED_LAST_SEEN_COLUMN,
  STORED_TIMESTAMP_COLUMN,
  CHANGE_DETECTION_STORED_COLUMNS,
} from './change_detection';

import {
  buildExtractionSourceClause,
  buildSetFieldsByCondition,
  buildSetFieldsByConditionAssignments,
  type PaginationParams,
  type PaginationFields,
  type LogSlicePaginationParams,
  ENGINE_METADATA_UNTYPED_ID_FIELD,
  ENGINE_METADATA_TYPE_FIELD,
  MAIN_ENTITY_ID_FIELD,
  ENTITY_NAME_FIELD,
  ENTITY_TYPE_FIELD,
  TIMESTAMP_FIELD,
  MAX_COLLECTED_VALUES_PER_FIELD,
  aggregationStats,
  fieldsToKeep,
  extractPaginationParams,
  buildPaginationCursorFilter,
  buildPaginationSortAndLimit,
  mapPostAggFilterFieldsToRecentForEsql,
  NULLIFY_UNMAPPED_FIELDS_SETTING,
} from './query_builder_commons';

export const HASHED_ID_FIELD = 'entity.hashedId';

export const MAIN_EXTRACTION_PAGINATION_FIELDS: PaginationFields = {
  finalIdField: ENGINE_METADATA_UNTYPED_ID_FIELD,
  idFieldInQuery: recentData(ENGINE_METADATA_UNTYPED_ID_FIELD),
};

const FIELDS_TO_KEEP = [
  TIMESTAMP_FIELD,
  MAIN_ENTITY_ID_FIELD,
  ENTITY_NAME_FIELD,
  ENGINE_METADATA_UNTYPED_ID_FIELD,
  HASHED_ID_FIELD,
  ENGINE_METADATA_TYPE_FIELD,
  ENGINE_METADATA_EXTRACTION_CONTENT_HASH_FIELD,
];

interface LogsExtractionQueryParams {
  indexPatterns: string[];
  latestIndex: string;
  entityDefinition: GatedEntityDefinition<ManagedEntityDefinition>;
  docsLimit: number;
  fromDateISO: string;
  toDateISO: string;
  pagination?: PaginationParams;
  logsPageCursorStart?: LogSlicePaginationParams;
  logsPageCursorEnd?: LogSlicePaginationParams;
  samplingRate?: number;
  changeDetectionEnabled?: boolean;
}

const LAST_SEEN_FIELD = 'entity.lifecycle.last_seen';

export function buildLogsExtractionEsqlQuery({
  indexPatterns,
  entityDefinition,
  fromDateISO,
  toDateISO,
  docsLimit,
  latestIndex,
  pagination,
  logsPageCursorStart,
  logsPageCursorEnd,
  samplingRate,
  changeDetectionEnabled = false,
}: LogsExtractionQueryParams): string {
  const { type, extraction } = entityDefinition;
  const { fields, entityTypeFallback, postAggFilter } = extraction;

  if (
    samplingRate !== undefined &&
    (!Number.isFinite(samplingRate) || samplingRate <= 0 || samplingRate > 1)
  ) {
    throw new Error(`samplingRate must be in (0, 1], got ${samplingRate}`);
  }

  const parts = [];

  parts.push(`${NULLIFY_UNMAPPED_FIELDS_SETTING}`);

  // FROM and WHERE
  parts.push(
    buildExtractionSourceClause({
      indexPatterns,
      entityDefinition,
      fromDateISO,
      toDateISO,
      logsPageCursorStart,
      logsPageCursorEnd,
    })
  );

  // Right after the source filter and before any computation: the only position where sampling
  // reduces the rows entering EVAL/STATS/LOOKUP JOIN rather than dropping finished entity rows.
  if (samplingRate !== undefined && samplingRate < 1) {
    parts.push(`| SAMPLE ${samplingRate}`);
  }

  // Single | EVAL stage: later assignments can reference columns from earlier ones.
  {
    const fieldEvalsEsql = getFieldEvaluationsEsql(entityDefinition);
    const euidEsql = getEuidEsqlEvaluation(
      entityDefinition,
      recentData(ENGINE_METADATA_UNTYPED_ID_FIELD),
      { withTypeId: false }
    );
    parts.push(`| EVAL ${fieldEvalsEsql ? `${fieldEvalsEsql},\n ${euidEsql}` : euidEsql}`);
  }

  // Entity ids at or before the cursor were already emitted by an earlier page, so their rows
  // are dropped before STATS, LOOKUP JOIN and postAggFilter spend work on them. It must sit
  // after the EVAL that computes the id and before anything that aggregates by it.
  parts.push(...buildPaginationCursorFilter(MAIN_EXTRACTION_PAGINATION_FIELDS, pagination));

  if (extraction.whenConditionTrueSetFieldsPreAgg?.length) {
    for (const entry of extraction.whenConditionTrueSetFieldsPreAgg) {
      parts.push(buildSetFieldsByCondition(entry));
    }
  }

  // Main stats aggregation from incoming data
  parts.push(`| STATS
    ${recentData('timestamp')} = MAX(${TIMESTAMP_FIELD}),
    ${aggregationStats(fields)}
    BY ${recentData(ENGINE_METADATA_UNTYPED_ID_FIELD)}`);

  // If there is no post aggregation filter we can paginate before the lookup join
  // and save some performance
  if (!postAggFilter) {
    parts.push(...buildPaginationSortAndLimit(docsLimit, MAIN_EXTRACTION_PAGINATION_FIELDS));
  }

  // Builds the main entity id
  parts.push(
    `| EVAL ${recentData(MAIN_ENTITY_ID_FIELD)} = ${getMainEntityIdFromUntypedEsql(
      entityDefinition,
      recentData(ENGINE_METADATA_UNTYPED_ID_FIELD)
    )}`
  );

  // The aggregation leaves only `recent.*` columns, so these names are free until the join. An older
  // latest index lacks them, and the join resolves every column the query names; where it maps them,
  // its value replaces the null.
  parts.push(...getUnmappedLatestFieldPlaceholders(fields.map(({ destination }) => destination)));
  // The content hash is set to null here in case the latest index does not have it yet; the join
  // replaces the null with the stored value when the index does.
  parts.push(`| EVAL ${ENGINE_METADATA_EXTRACTION_CONTENT_HASH_FIELD} = TO_STRING(null)`);

  // Lookup join to the latest index to perform data retention
  parts.push(`| LOOKUP JOIN _coordinator:${latestIndex}
      ON ${recentData(MAIN_ENTITY_ID_FIELD)} == ${MAIN_ENTITY_ID_FIELD}`);

  // If change detection is on, add the stored `@timestamp` and `entity.lifecycle.last_seen` as two extra columns,
  // so they can be used on the change detection comparison.
  const carriesStoredTimestamps =
    changeDetectionEnabled && fields.some(({ destination }) => destination === LAST_SEEN_FIELD);
  if (carriesStoredTimestamps) {
    parts.push(
      `| EVAL ${STORED_TIMESTAMP_COLUMN} = ${TIMESTAMP_FIELD}, ${STORED_LAST_SEEN_COLUMN} = ${LAST_SEEN_FIELD}`
    );
  }

  if (postAggFilter) {
    // If it has post aggregation filter, we filter it right after lookup join
    parts.push(
      buildPostAggFilter(mapPostAggFilterFieldsToRecentForEsql(postAggFilter, entityDefinition))
    );
    // then we can paginate after the post aggregation filter
    parts.push(...buildPaginationSortAndLimit(docsLimit, MAIN_EXTRACTION_PAGINATION_FIELDS));
  }

  if (extraction.whenConditionTrueSetFieldsAfterStats?.length) {
    // Merge all post-STATS overrides into a single | EVAL stage.
    const postStatsAssignments = extraction.whenConditionTrueSetFieldsAfterStats.map((entry) =>
      buildSetFieldsByConditionAssignments(entry, {
        entityFields: fields,
        useRecentDataPrefix: true,
      })
    );
    parts.push(`| EVAL ${postStatsAssignments.join(',\n    ')}`);
  }

  // Perform the final merge of the fields between latest and recent data
  // and some custom field evaluations, like type and name fallback
  parts.push(`| EVAL ${mergedFieldStats(MAIN_ENTITY_ID_FIELD, fields)},
              ${customFieldEvalLogic(type, entityTypeFallback)}`);

  // Rename the fields to the final names
  parts.push(`| RENAME
    ${recentData(MAIN_ENTITY_ID_FIELD)} AS ${MAIN_ENTITY_ID_FIELD},
    ${recentData(ENGINE_METADATA_UNTYPED_ID_FIELD)} AS ${ENGINE_METADATA_UNTYPED_ID_FIELD}`);

  // keep recent data fields
  parts.push(
    `| KEEP ${fieldsToKeep(
      fields,
      carriesStoredTimestamps
        ? [...FIELDS_TO_KEEP, ...CHANGE_DETECTION_STORED_COLUMNS]
        : FIELDS_TO_KEEP
    )}`
  );

  // join everything together
  return parts.join('\n');
}

export function extractMainPaginationParams(
  esqlResponse: ESQLSearchResponse,
  maxDocs: number
): PaginationParams | undefined {
  return extractPaginationParams(esqlResponse, maxDocs, MAIN_EXTRACTION_PAGINATION_FIELDS);
}

function mergedFieldStats(idFieldName: string, fields: EntityField[]): string {
  return fields
    .filter((field) => field.retention.operation !== 'managed')
    .map((field) => {
      const { retention, destination: dest } = field;
      const recentDest = recentData(dest);
      if (dest === idFieldName) {
        return null;
      }

      switch (retention.operation) {
        case 'collect_values':
          // No new values leaves the column null, so the write skips it and a longer list
          // written by a maintainer or the API is not cut to the cap.
          return `${dest} = CASE(${recentDest} IS NOT NULL, MV_SLICE(MV_UNION(${recentDest}, ${dest}), 0, ${
            MAX_COLLECTED_VALUES_PER_FIELD - 1
          }))`;
        case 'prefer_newest_value':
          return `${dest} = COALESCE(${recentDest}, ${dest})`;
        case 'prefer_oldest_value':
          return `${dest} = COALESCE(${dest}, ${recentDest})`;
        default:
          throw new Error('unknown field operation');
      }
    })
    .filter(Boolean)
    .join(',\n ');
}

function customFieldEvalLogic(type: EntityType, entityTypeFallback?: string): string {
  const evals = [
    `${TIMESTAMP_FIELD} = ${recentData('timestamp')}`,
    `${ENTITY_NAME_FIELD} = CASE(${esqlIsNotNullOrEmpty(
      ENTITY_NAME_FIELD
    )}, ${ENTITY_NAME_FIELD}, ${recentData(ENGINE_METADATA_UNTYPED_ID_FIELD)})`,
    `${ENGINE_METADATA_TYPE_FIELD} = "${type}"`,
    `${HASHED_ID_FIELD} = HASH("${HASH_ALG}", ${recentData(MAIN_ENTITY_ID_FIELD)})`,
  ];

  if (entityTypeFallback) {
    evals.push(`${ENTITY_TYPE_FIELD} = COALESCE(${ENTITY_TYPE_FIELD}, "${entityTypeFallback}")`);
  }

  return evals.join(',\n ');
}

function getMainEntityIdFromUntypedEsql(
  { identityField, type }: EntityDefinition,
  untypedIdExpression: string
): string {
  if (identityField.skipTypePrepend) {
    return untypedIdExpression;
  }
  return `CONCAT("${type}:", ${untypedIdExpression})`;
}

/** ESQL WHERE clause fragment after LOOKUP JOIN when entity definition has postAggFilter; otherwise empty. */
function buildPostAggFilter(postAggFilter: Condition): string {
  return `| WHERE ${conditionToESQL(postAggFilter)} `;
}
