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
  buildRiskLevelEvals,
  groupMarkerEval,
} from '../../../home/needs_attention_tiles/queries/risk_history';
import { TIME_RANGE_DAYS } from '../../../home/queries/time_range';
import type { TimeRange } from '../../../home/queries/time_range';
import { POSTURE_LEVELS } from '../risk_posture_types';
import type { LevelCounts, PostureLevel, PostureSeriesPoint } from '../risk_posture_types';

/*
 * The risk posture chart counts the entities at each risk level at each point of the range, from
 * the risk score history.
 *
 * The history is a log of snapshots, so the level of an entity at a point is its last snapshot in
 * the two hours before it. Scoring runs hourly, so each of those windows holds at least one run,
 * and reading only the windows (not every doc back to the start of the range) keeps the cost
 * proportional to the number of points. The group's level wins over the entity's own when it has
 * one.
 *
 * One query returns every point, as the columns of a single row. Each doc is assigned to the point
 * whose window holds it, the last level is taken per entity and point, and the points become
 * columns. The entity store is then joined once per entity, only to leave out aliases: a group
 * counts once, through its main entity, whose history holds the group's level.
 *
 * An entity that never had a risk doc is not in the history, so it cannot be counted here.
 */

const POSTURE_LEVEL_NUMBER: Record<PostureLevel, number> = {
  Critical: 4,
  High: 3,
  Moderate: 2,
  Low: 1,
};

/**
 * Hours between two points of the chart. Each point reads the two hours of risk docs before its
 * moment, so the cost of the series grows with the number of points, not with the range.
 */
const POINT_STEP_HOURS: Record<TimeRange, number> = { '24h': 3, '7d': 24, '30d': 24 };

interface PostureWindow {
  stepHours: number;
  points: number;
}

/** Returns the hours between two points and the number of points, which together cover the range. */
export const getPostureWindow = (timeRange: TimeRange): PostureWindow => {
  const stepHours = POINT_STEP_HOURS[timeRange];
  return { stepHours, points: (TIME_RANGE_DAYS[timeRange] * 24) / stepHours + 1 };
};

/** Returns the result column of the count of `level` at point `k` (0 = now). */
export const postureColumn = (level: PostureLevel, k: number): string =>
  `${level.toLowerCase()}_${k}`;

/** Returns the result column of the entities that have any risk level at point `k` (0 = now). */
export const scoredColumn = (k: number): string => `scored_${k}`;

const SLOT_COLUMN = 'slot';
const HOURS_BACK_COLUMN = 'hours_back';
const LEVEL_AT = (slot: number): string => `level_at_${slot}`;
const IS_AT_LEVEL = (level: string, slot: number): string => `is_${level.toLowerCase()}_${slot}`;

export const buildRiskPostureSeriesQuery = (
  spaceId: string,
  entitiesIndexName: string,
  timeRange: TimeRange
): string => {
  const { stepHours, points } = getPostureWindow(timeRange);
  const slots = Array.from({ length: points }, (_, slot) => slot);
  const oldestHoursBack = (points - 1) * stepHours;

  // `level_at_3 = MAX(slot_level) WHERE slot == 3`: the level an entity had at point 3.
  const entityLevelAtPointColumns = slots.map(
    (slot) => `${LEVEL_AT(slot)} = MAX(slot_level) WHERE ${SLOT_COLUMN} == ${slot}`
  );
  // `is_high_3 = CASE(level_at_3 == 3, 1, null)`: 1 when the entity was High at point 3, else null,
  // so that COUNT counts exactly the entities at that level.
  const isAtLevelColumns = slots.flatMap((slot) =>
    POSTURE_LEVELS.map(
      (level) =>
        `${IS_AT_LEVEL(level, slot)} = CASE(${LEVEL_AT(slot)} == ${POSTURE_LEVEL_NUMBER[level]}, 1, null)`
    )
  );
  // `high_3 = COUNT(is_high_3)`: the entities that were High at point 3. `scored_3` counts the
  // entities that had any level at point 3.
  const entitiesAtLevelColumns = slots.flatMap((slot) => [
    ...POSTURE_LEVELS.map(
      (level) => `${postureColumn(level, slot)} = COUNT(${IS_AT_LEVEL(level, slot)})`
    ),
    `${scoredColumn(slot)} = COUNT(${LEVEL_AT(slot)})`,
  ]);
  // True for a doc inside the window of any point. Plain @timestamp ranges, so that Elasticsearch
  // reads only the windows instead of every doc since the oldest moment.
  const slotWindows = slots
    .map((slot) => {
      const hoursBack = slot * stepHours;
      return `(@timestamp > NOW() - ${
        hoursBack + BOUNDARY_WINDOW_HOURS
      }h AND @timestamp <= NOW() - ${hoursBack}h)`;
    })
    .join(' OR ');

  return [
    `SET unmapped_fields="nullify";`,
    `FROM ${getRiskScoreTimeSeriesIndex(spaceId)}`,
    // Throw away every doc older than the oldest point's window
    `| WHERE @timestamp >= NOW() - ${oldestHoursBack + BOUNDARY_WINDOW_HOURS}h`,
    // Keep only the docs inside a point's window: the 2 hours before its moment. Docs between two windows are dropped
    `| WHERE ${slotWindows}`,
    // Create the needed columns: hours_back, entity_euid, level_num (POSTURE_LEVEL_NUMBER), is_group
    `| EVAL ${HOURS_BACK_COLUMN} = DATE_DIFF("hour", @timestamp, NOW())`,
    ...buildRiskLevelEvals(''),
    groupMarkerEval(''),
    // Set the slot column: the point whose window holds the doc. For example: if the step is 3 hours, the doc at 2:00 is in slot 0, the doc at 3:00 is in slot 1, etc.
    `| EVAL ${SLOT_COLUMN} = ${HOURS_BACK_COLUMN} / ${stepHours}`,
    `| WHERE ${HOURS_BACK_COLUMN} <= ${SLOT_COLUMN} * ${stepHours} + ${BOUNDARY_WINDOW_HOURS - 1}`,
    // For each entity, slot and type (own or group), keep only the newest snapshot, older snapshots in the same window are ignored
    `| STATS slot_level = LAST(level_num, @timestamp) BY entity_euid, ${SLOT_COLUMN}, is_group`,
    // Put the group level and the own level side by side, then use the group's level when there is one, else the entity's own
    `| EVAL group_level = CASE(is_group == 1, slot_level, null), own_level = CASE(is_group == 0, slot_level, null)`,
    `| STATS group_level = MAX(group_level), own_level = MAX(own_level) BY entity_euid, ${SLOT_COLUMN}`,
    `| EVAL slot_level = COALESCE(group_level, own_level)`,
    // Pivot: one row per entity, with one column per point
    `| STATS`,
    `    ${entityLevelAtPointColumns.join(',\n    ')}`,
    `    BY entity_euid`,
    // Join the entity store, then drop entities that are not in it, and drop aliases
    `| RENAME entity_euid AS \`entity.id\``,
    `| LOOKUP JOIN ${entitiesIndexName} ON entity.id`,
    `| WHERE entity.name IS NOT NULL AND \`entity.relationships.resolution.resolved_to\` IS NULL`,
    // Count the entities at each level, at each point, in one row
    `| EVAL ${isAtLevelColumns.join(',\n       ')}`,
    `| STATS`,
    `    ${entitiesAtLevelColumns.join(',\n    ')}`,
  ].join('\n');
};

export const buildEmptyPostureSeries = (timeRange: TimeRange): PostureSeriesPoint[] => {
  const { stepHours, points } = getPostureWindow(timeRange);
  return Array.from({ length: points }, (_, i) => ({
    hoursBack: (points - 1 - i) * stepHours,
    counts: null,
    scored: 0,
  }));
};

const readNumber = (row: readonly unknown[], index: number, column: string): number => {
  if (index < 0) throw new Error(`The ES|QL series response has no "${column}" column`);
  const value = row[index];
  return typeof value === 'number' ? value : 0;
};

/**
 * Reads the single result row of the series query into oldest-first points. A point where no entity
 * had a risk doc is a gap (null counts).
 */
export const readPostureSeries = (
  raw: ESQLSearchResponse,
  timeRange: TimeRange
): PostureSeriesPoint[] => {
  const row = raw.values?.[0];
  if (!row) throw new Error('The ES|QL series response has no row');
  const { stepHours, points } = getPostureWindow(timeRange);
  const indexOf = (column: string) => raw.columns?.findIndex((c) => c.name === column) ?? -1;
  return Array.from({ length: points }, (_, i) => {
    const k = points - 1 - i;
    const scored = readNumber(row, indexOf(scoredColumn(k)), scoredColumn(k));
    const counts =
      scored === 0
        ? null
        : (Object.fromEntries(
            POSTURE_LEVELS.map((level) => {
              const column = postureColumn(level, k);
              return [level, readNumber(row, indexOf(column), column)];
            })
          ) as LevelCounts);
    return { hoursBack: k * stepHours, counts, scored };
  });
};
