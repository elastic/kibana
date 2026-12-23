/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CriticalityLevelsForBulkUpload } from '../../../../../common/entity_analytics/asset_criticality/constants';
import { RiskSeverity } from '../../../../../common/search_strategy';
import {
  CRITICALITY_FIELD,
  RESOLUTION_RISK_LEVEL_FIELD,
  RESOLVED_TO_FIELD,
  RISK_LEVEL_FIELD,
} from '../../home/entities_grid/common';
import { ESQL_MAX_RESULT_ROWS } from '../../home/entities_grid/queries/esql';
import {
  ENTITY_TYPE_FILTER,
  SET_UNMAPPED_NULLIFY,
  buildLookupJoinClause,
  getEntityAlias,
} from '../../home/entities_grid/queries/esql_fragments';
import {
  buildCriticalityLevelExpression,
  buildCriticalityRankExpression,
  buildExtreme,
} from '../../home/entities_grid/queries/resolved_entities';
import type { EsqlRunner } from '../../home/entities_grid/queries/types';

/** Resolved entities by criticality level, then by risk level. */
export type CriticalityRiskCounts = Record<string, Record<string, number>>;

const UNASSIGNED = CriticalityLevelsForBulkUpload.UNASSIGNED;

/** A resolved entity's risk level is its group's, else its own. */
const LEVEL_EVAL = `COALESCE(${RESOLUTION_RISK_LEVEL_FIELD}, ${RISK_LEVEL_FIELD}, "${RiskSeverity.Unknown}")`;

/** Main entities (the resolved entities) by their own criticality. */
export const buildOwnCriticalityCountsQuery = (namespace: string): string[] => [
  SET_UNMAPPED_NULLIFY,
  `FROM ${getEntityAlias(namespace)}`,
  `| WHERE ${ENTITY_TYPE_FILTER} AND ${RESOLVED_TO_FIELD} IS NULL`,
  `| EVAL criticality = COALESCE(${CRITICALITY_FIELD}, "${UNASSIGNED}"), level = ${LEVEL_EVAL}`,
  '| STATS n = COUNT(*) BY criticality, level',
  `| LIMIT ${ESQL_MAX_RESULT_ROWS}`,
];

/**
 * The groups with a higher criticality than their main entity's own: a group takes the highest
 * criticality of its members, so this happens when one of its aliases is higher than the main
 * entity. Groups where no alias is higher are not returned.
 *
 * It returns how many such groups there are for each move and risk level, for example:
 *
 *   own_criticality | group_criticality | level    | n
 *   low_impact      | extreme_impact    | Critical | 1   (main entity low, an alias extreme)
 *   unassigned      | high_impact       | Low      | 2   (main entities without one, an alias high)
 */
export const buildGroupsWithHigherCriticalityQuery = (
  namespace: string,
  concreteEntityIndexName: string
): string[] => [
  SET_UNMAPPED_NULLIFY,
  `FROM ${getEntityAlias(namespace)}`,
  `| WHERE ${ENTITY_TYPE_FILTER} AND ${RESOLVED_TO_FIELD} IS NOT NULL`,
  `| EVAL rank = ${buildCriticalityRankExpression(CRITICALITY_FIELD)}`,
  `| STATS alias_rank = MAX(rank) BY group_key = ${RESOLVED_TO_FIELD}`,
  '| RENAME group_key AS `entity.id`',
  buildLookupJoinClause(concreteEntityIndexName),
  // Drops groups whose main entity doc is missing.
  `| WHERE ${ENTITY_TYPE_FILTER} AND ${RESOLVED_TO_FIELD} IS NULL`,
  `| EVAL own_rank = ${buildCriticalityRankExpression(CRITICALITY_FIELD)}`,
  `| EVAL group_rank = ${buildExtreme('GREATEST', 'own_rank', 'alias_rank')}`,
  `| EVAL own_criticality = COALESCE(${CRITICALITY_FIELD}, "${UNASSIGNED}"), group_criticality = COALESCE(${buildCriticalityLevelExpression('group_rank')}, "${UNASSIGNED}"), level = ${LEVEL_EVAL}`,
  '| WHERE own_criticality != group_criticality',
  '| STATS n = COUNT(*) BY own_criticality, group_criticality, level',
  `| LIMIT ${ESQL_MAX_RESULT_ROWS}`,
];

const addCount = (
  counts: CriticalityRiskCounts,
  criticality: unknown,
  level: unknown,
  n: number
) => {
  if (typeof criticality !== 'string' || typeof level !== 'string') return;
  const byLevel = counts[criticality] ?? {};
  counts[criticality] = { ...byLevel, [level]: Math.max(0, (byLevel[level] ?? 0) + n) };
};

/** Resolved entities by their group's criticality and risk level, one per resolved entity. */
export const fetchCriticalityRiskCounts = async (
  { namespace, concreteEntityIndexName }: { namespace: string; concreteEntityIndexName: string },
  runQuery: EsqlRunner
): Promise<CriticalityRiskCounts> => {
  const [own, groupsWithHigherCriticality] = await Promise.all([
    runQuery(buildOwnCriticalityCountsQuery(namespace)),
    runQuery(buildGroupsWithHigherCriticalityQuery(namespace, concreteEntityIndexName)),
  ]);
  const counts: CriticalityRiskCounts = {};
  own.forEach(({ criticality, level, n }) => addCount(counts, criticality, level, Number(n)));
  groupsWithHigherCriticality.forEach(
    ({ own_criticality: from, group_criticality: to, level, n }) => {
      addCount(counts, from, level, -Number(n));
      addCount(counts, to, level, Number(n));
    }
  );
  // Remove levels with no counts left after merging the main entities and groups counts.
  return Object.fromEntries(
    Object.entries(counts).map(([criticality, byLevel]) => [
      criticality,
      Object.fromEntries(Object.entries(byLevel).filter(([, count]) => count > 0)),
    ])
  );
};
