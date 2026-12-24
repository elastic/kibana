/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ESQLSearchResponse } from '@kbn/es-types';
import { getRiskScoreTimeSeriesIndex } from '../../../../../../common/entity_analytics/risk_engine';
import {
  BOUNDARY_WINDOW_HOURS,
  buildRiskScoreAndLevelEvals,
  groupMarkerEval,
} from '../../../home/needs_attention_tiles/queries/risk_history';
import { getEntityAnalyticsEntityTypes } from '../../../../../../common/entity_analytics/utils';
import { ENTITY_TYPE_FIELD } from '../../../home/entities_grid/common';

/*
 * The entities behind a spike: how many moved into High or Critical between two moments of the
 * chart, and the first few of them by name. The moments are the two points of the spike.
 *
 * It reads the risk score history the way the series query does: the level of an entity at a moment
 * is its last snapshot in the two hours before it, the group's level wins over the entity's own,
 * the entity store is joined to leave out entities that are not in it, and aliases are dropped
 * (a group counts once, through its main entity).
 */

const SPIKE_NAMED_ENTITIES = 2;
const HIGH_LEVEL_NUMBER = 3;
const RESOLVED_TO_FIELD = 'entity.relationships.resolution.resolved_to';
const RESOLUTION_LEVEL_FIELD = 'entity.relationships.resolution.risk.calculated_level';
const RESOLUTION_SCORE_FIELD = 'entity.relationships.resolution.risk.calculated_score_norm';

const atMoment = (epochMs: number): string => `TO_DATETIME("${new Date(epochMs).toISOString()}")`;

/**
 * Returns the lines of a sub-query that gives each entity's last level (1 Low to 4 Critical) and
 * score at one moment. The level and the score come from the group's docs if the entity has any,
 * else from its own.
 */
const buildLevelAndScoreBranch = (
  riskScoreIndex: string,
  at: string,
  levelColumn: string,
  scoreColumn: string
): string[] => [
  `  FROM ${riskScoreIndex}`,
  `  | WHERE @timestamp >= ${at} - ${BOUNDARY_WINDOW_HOURS} hours AND @timestamp <= ${at}`,
  ...buildRiskScoreAndLevelEvals('  '),
  groupMarkerEval('  '),
  `  | STATS last_level = LAST(level_num, @timestamp), last_score = LAST(risk_score, @timestamp) BY entity_euid, is_group`,
  `  | EVAL group_level = CASE(is_group == 1, last_level, null), own_level = CASE(is_group == 0, last_level, null),`,
  `         group_score = CASE(is_group == 1, last_score, null), own_score = CASE(is_group == 0, last_score, null)`,
  `  | STATS group_level = MAX(group_level), own_level = MAX(own_level), group_score = MAX(group_score), own_score = MAX(own_score) BY entity_euid`,
  `  | EVAL ${levelColumn} = COALESCE(group_level, own_level), ${scoreColumn} = COALESCE(group_score, own_score)`,
  `  | KEEP entity_euid, ${levelColumn}, ${scoreColumn}`,
  `  | RENAME entity_euid AS \`entity.id\``,
];

/**
 * Returns the lines of a sub-query that gives each entity's level and score now, from the entity
 * store: the group's if the entity has one, else its own, for the entities the chart counts now. The
 * newest point of the chart is the live count of the store, so a spike that ends there reads its
 * entities from the store too, and agrees with it.
 */
const buildCurrentLevelAndScoreBranch = (entitiesIndexName: string): string[] => [
  `  FROM ${entitiesIndexName}`,
  `  | WHERE \`${RESOLVED_TO_FIELD}\` IS NULL AND ${ENTITY_TYPE_FIELD} IN (${getEntityAnalyticsEntityTypes()
    .map((type) => `"${type}"`)
    .join(', ')})`,
  `  | EVAL current_level = COALESCE(\`${RESOLUTION_LEVEL_FIELD}\`, entity.risk.calculated_level),`,
  `         score_after = COALESCE(\`${RESOLUTION_SCORE_FIELD}\`, entity.risk.calculated_score_norm)`,
  // Nested single-condition CASEs: ES|QL evaluates a multi-condition CASE one row at a time.
  `  | EVAL level_low = CASE(current_level == "Low", 1, 0),`,
  `         level_moderate = CASE(current_level == "Moderate", 2, level_low),`,
  `         level_high = CASE(current_level == "High", 3, level_moderate),`,
  `         level_after = CASE(current_level == "Critical", 4, level_high)`,
  `  | KEEP \`entity.id\`, level_after, score_after`,
];

/**
 * Returns the query of the entities that moved into High or Critical: every row carries the total
 * (`moved_in`), and only the first `SPIKE_NAMED_ENTITIES` rows are returned, the biggest score
 * rise first.
 */
export const buildRiskSpikeDetailsQuery = (
  spaceId: string,
  entitiesIndexName: string,
  startTime: number,
  endTime: number,
  endsOnNewestPoint = false
): string => {
  const index = getRiskScoreTimeSeriesIndex(spaceId);
  return [
    `SET unmapped_fields="nullify";`,
    // One row per entity and moment: its level and score at the start, and at the end.
    'FROM (',
    ...buildLevelAndScoreBranch(index, atMoment(startTime), 'level_before', 'score_before'),
    '), (',
    ...(endsOnNewestPoint
      ? buildCurrentLevelAndScoreBranch(entitiesIndexName)
      : buildLevelAndScoreBranch(index, atMoment(endTime), 'level_after', 'score_after')),
    ')',
    // Put the two moments side by side: one row per entity, null where it had no level at a moment.
    `| STATS level_before = MAX(level_before), score_before = MAX(score_before), level_after = MAX(level_after), score_after = MAX(score_after) BY \`entity.id\``,
    // Join the entity store for the name and the type. Leave out the entities the store does not know (no name) and aliases (a group counts once, through its main entity).
    `| LOOKUP JOIN ${entitiesIndexName} ON entity.id`,
    `| WHERE entity.name IS NOT NULL AND \`${RESOLVED_TO_FIELD}\` IS NULL`,
    // Keep the entities that were below High at the start and High or Critical at the end.
    `| EVAL was_high = CASE(level_before >= ${HIGH_LEVEL_NUMBER}, 1, 0), is_high = CASE(level_after >= ${HIGH_LEVEL_NUMBER}, 1, 0)`,
    `| WHERE is_high == 1 AND was_high == 0`,
    // Counts before the list is cut, and adds the total to every row. No row comes back if no entity moved in.
    `| INLINE STATS moved_in = COUNT(*)`,
    // An entity with no score at the start counts as having had 0, so its change is its whole score.
    `| EVAL score_change = score_after - COALESCE(score_before, 0)`,
    `| SORT score_change DESC, entity.name ASC`,
    `| LIMIT ${SPIKE_NAMED_ENTITIES}`,
    `| KEEP \`entity.id\`, entity.name, ${ENTITY_TYPE_FIELD}, score_change, moved_in`,
  ].join('\n');
};

export interface RiskSpikeDetails {
  /** How many entities moved into High or Critical. */
  movedIn: number;
  /** The first of them, the biggest score rise first. */
  movers: RiskSpikeMover[];
}

export interface RiskSpikeMover {
  entityId: string;
  name: string;
  type: string | undefined;
  scoreChange: number;
}

const columnIndex = (raw: ESQLSearchResponse, column: string): number => {
  const index = raw.columns?.findIndex(({ name }) => name === column) ?? -1;
  if (index < 0) throw new Error(`The ES|QL response has no "${column}" column`);
  return index;
};

export const readRiskSpikeDetails = (raw: ESQLSearchResponse): RiskSpikeDetails => {
  const rows = raw.values ?? [];
  if (rows.length === 0) return { movedIn: 0, movers: [] };
  const id = columnIndex(raw, 'entity.id');
  const name = columnIndex(raw, 'entity.name');
  const type = columnIndex(raw, ENTITY_TYPE_FIELD);
  const change = columnIndex(raw, 'score_change');
  const total = rows[0][columnIndex(raw, 'moved_in')];
  const movers = rows.flatMap((row) => {
    const entityId = row[id];
    const entityName = row[name];
    if (typeof entityId !== 'string' || typeof entityName !== 'string') return [];
    const rawType = row[type];
    const scoreChange = row[change];
    return [
      {
        entityId,
        name: entityName,
        type: typeof rawType === 'string' ? rawType : undefined,
        scoreChange: typeof scoreChange === 'number' ? scoreChange : 0,
      },
    ];
  });
  return { movedIn: typeof total === 'number' ? total : 0, movers };
};
