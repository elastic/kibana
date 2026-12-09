/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALERT_EVENTS_DATA_STREAM } from '@kbn/alerting-v2-constants';

/**
 * Alert episodes drawn on charts, shared by the two ways of drawing them: the library annotation
 * group the server task writes per space, and the overlay drawn on matching dashboard charts. Both
 * run the same query and draw the same three annotations, so their hover and click look the same.
 */

/** Prefix of the library groups the annotation group task creates, one per space. */
export const ALERT_EPISODES_GROUP_ID_PREFIX = 'alerting-v2-alert-episodes-' as const;

/**
 * The group type is multi-namespace, so saved object IDs are global, not per space: creating
 * the same ID in a second space conflicts with the first. Each space therefore gets its own ID.
 */
export const getAlertEpisodesGroupId = (spaceId: string): string =>
  `${ALERT_EPISODES_GROUP_ID_PREFIX}${spaceId}`;

/** Columns of the episodes query. */
export const EPISODE_START_COLUMN = 'started_at' as const;
export const EPISODE_RECOVERED_COLUMN = 'recovered_at' as const;
/** The recovery time, or now while the episode is still open. */
export const EPISODE_END_COLUMN = 'ended_at' as const;
/** `ongoing` or `recovered`. */
export const EPISODE_STATE_COLUMN = 'episode_state' as const;
export const EPISODE_ID_COLUMN = 'episode.id' as const;
export const RULE_ID_COLUMN = 'rule.id' as const;
/** The rule's reason for the episode's last breach; empty when the rule has no reason template. */
export const EPISODE_REASON_COLUMN = 'reason' as const;

/** Columns the hover and the click popover list besides the rule, in this order. */
export const EPISODE_EXTRA_COLUMNS = [
  EPISODE_ID_COLUMN,
  EPISODE_STATE_COLUMN,
  EPISODE_REASON_COLUMN,
] as const;

/** Every column the hover lists, in its order: the extras, then the rule. */
export const EPISODE_TOOLTIP_COLUMNS = [...EPISODE_EXTRA_COLUMNS, RULE_ID_COLUMN] as const;

export type EpisodeAnnotationKind = 'episode' | 'started' | 'ended';

interface EpisodeAnnotationStyle {
  readonly label: string;
  readonly color: string;
  /** Markers only. */
  readonly icon?: string;
}

/**
 * The three annotations over the episodes: a shaded range while an episode is active, a marker
 * where it started, and a marker where it recovered. Ranges are danger red at 10% so bars stay
 * readable.
 */
export const EPISODE_ANNOTATIONS: Readonly<Record<EpisodeAnnotationKind, EpisodeAnnotationStyle>> =
  {
    episode: { label: 'Alert episode', color: '#BD271E1A' },
    started: { label: 'Alert episode started', color: '#BD271E', icon: 'alert' },
    ended: { label: 'Alert episode ended', color: '#00BFB3', icon: 'flag' },
  };

const toEsqlString = (value: string): string =>
  `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

interface EpisodesQueryParams {
  readonly spaceId: string;
  /** Only these rules' episodes; every rule of the space when left out. */
  readonly ruleIds?: readonly string[];
  /** Keeps the latest episodes only. */
  readonly limit?: number;
}

/**
 * The episodes of a space's alerts: each episode's first active event, its recovery, an end that
 * is the recovery or now while the episode is open, and the reason of its last breach. The rule
 * events stream spans every space, so the query carries the space. Lens adds the chart's time
 * range on `@timestamp`, so an episode that started before the range starts at its beginning.
 */
export const buildEpisodesQuery = ({ spaceId, ruleIds, limit }: EpisodesQueryParams): string => {
  const ruleFilter =
    ruleIds === undefined
      ? ''
      : ` AND ${RULE_ID_COLUMN} IN (${ruleIds.map(toEsqlString).join(', ')})`;
  return [
    `FROM ${ALERT_EVENTS_DATA_STREAM}`,
    `| WHERE type == "alert" AND space_id == ${toEsqlString(spaceId)}${ruleFilter}`,
    `| STATS ${EPISODE_START_COLUMN} = MIN(@timestamp) WHERE episode.status == "active",` +
      ` ${EPISODE_RECOVERED_COLUMN} = MIN(@timestamp) WHERE episode.status == "inactive",` +
      // The last non-null reason, so a recovered episode keeps the reason of its last breach.
      ` ${EPISODE_REASON_COLUMN} = LAST(${EPISODE_REASON_COLUMN}, @timestamp)` +
      ` WHERE ${EPISODE_REASON_COLUMN} IS NOT NULL BY ${EPISODE_ID_COLUMN}, ${RULE_ID_COLUMN}`,
    `| WHERE ${EPISODE_START_COLUMN} IS NOT NULL`,
    `| EVAL ${EPISODE_END_COLUMN} = COALESCE(${EPISODE_RECOVERED_COLUMN}, NOW()),` +
      ` ${EPISODE_STATE_COLUMN} = CASE(${EPISODE_RECOVERED_COLUMN} IS NULL, "ongoing", "recovered")`,
    ...(limit === undefined ? [] : [`| SORT ${EPISODE_START_COLUMN} DESC`, `| LIMIT ${limit}`]),
  ].join('\n');
};
