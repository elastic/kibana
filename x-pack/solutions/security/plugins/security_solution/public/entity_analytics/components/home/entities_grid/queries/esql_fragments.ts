/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeStringValue } from '@kbn/esql-utils';
import { getEntitiesAlias, ENTITY_LATEST } from '@kbn/entity-store/common';
import { getUnmappedLatestFieldPlaceholders } from '@kbn/entity-store/common/domain/latest_index_added_fields';
import {
  CRITICALITY_LEVELS,
  getCriticalityRank,
} from '../../../../../../common/entity_analytics/entity_store/resolution_group_values';
import { ALLOWED_ENTITY_TYPES, ENTITY_TYPE_FIELD } from '../common';

/**
 * ES|QL pieces shared by the grid queries and by code that must stay free of UI dependencies
 * (server-side tests import them), so keep browser-only imports out of this file.
 */

export const getEntityAlias = (namespace: string) => getEntitiesAlias(ENTITY_LATEST, namespace);

/**
 * Alert and anomaly indices don't map every EUID field, and an entity index created before the
 * definition stored a field lacks it; unmapped ones read as null instead of failing.
 */
export const SET_UNMAPPED_NULLIFY = 'SET unmapped_fields="nullify";';

export const toList = (items: readonly string[]) => items.map(escapeStringValue).join(', ');

/** Joins on `entity.id` only: ES|QL rejects KQL in `ON`, and the join needs a concrete index name. */
export const buildLookupJoinClause = (concreteEntityIndexName: string): string =>
  [
    // The grid keeps every field the entity store added to the latest index after it shipped.
    ...getUnmappedLatestFieldPlaceholders(),
    `| LOOKUP JOIN ${concreteEntityIndexName} ON \`entity.id\``,
  ].join('\n');

export const ENTITY_TYPE_FILTER = `${ENTITY_TYPE_FIELD} IN (${toList(ALLOWED_ENTITY_TYPES)})`;

/** ES|QL returns at most this many rows whatever the LIMIT (`esql.query.result_truncation_max_size`). */
export const ESQL_MAX_RESULT_ROWS = 10_000;

export const buildCriticalityRankExpression = (field: string): string =>
  `CASE(${CRITICALITY_LEVELS.map(
    (level) => `${field} == ${escapeStringValue(level)}, ${getCriticalityRank(level)}`
  ).join(', ')})`;

export const buildCriticalityLevelExpression = (rankField: string): string =>
  `CASE(${CRITICALITY_LEVELS.map(
    (level) => `${rankField} == ${getCriticalityRank(level)}, ${escapeStringValue(level)}`
  ).join(', ')})`;

/** `GREATEST` or `LEAST` of two values, either of which may be missing. */
export const buildExtreme = (fn: 'GREATEST' | 'LEAST', a: string, b: string): string =>
  `${fn}(COALESCE(${a}, ${b}), COALESCE(${b}, ${a}))`;
