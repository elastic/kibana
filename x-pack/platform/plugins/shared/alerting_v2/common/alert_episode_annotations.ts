/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildEpisodesBaseQuery } from '@kbn/alerting-v2-common-queries';

/**
 * Alert episodes drawn on charts, shared by the two ways of drawing them: the library annotation
 * group the server task writes per space, and the overlay drawn on matching dashboard charts. Both
 * run the alerts table's episodes query and draw the same three annotations, so their episodes,
 * hover and click match the table's.
 */

/** Prefix of the library groups the annotation group task creates, one per space. */
export const ALERT_EPISODES_GROUP_ID_PREFIX = 'alerting-v2-alert-episodes-' as const;

/**
 * The group type is multi-namespace, so saved object IDs are global, not per space: creating
 * the same ID in a second space conflicts with the first. Each space therefore gets its own ID.
 */
export const getAlertEpisodesGroupId = (spaceId: string): string =>
  `${ALERT_EPISODES_GROUP_ID_PREFIX}${spaceId}`;

/**
 * Layer choice of the group (its `params`): the ids of the rules whose episodes the layer shows.
 * Written for a linked dashboard's layer by the server, which keeps it in step with the rules
 * linking the dashboard; a layer without it shows every rule.
 */
export const ALERT_EPISODES_RULE_IDS_PARAM = 'ruleIds' as const;

/** Columns of the alerts table's episodes query, and the one the annotations add. */
/** The episode's first event in the chart's time range. */
export const EPISODE_START_COLUMN = 'first_timestamp' as const;
/** The episode's latest event in the chart's time range: its recovery once it is inactive. */
export const EPISODE_END_COLUMN = 'last_timestamp' as const;
/** Added for the end marker: the latest event, only once the episode is inactive. */
export const EPISODE_RECOVERED_COLUMN = 'recovered_at' as const;
/** The episode's latest status: `pending`, `active`, `recovering` or `inactive`. */
export const EPISODE_STATE_COLUMN = 'episode.status' as const;
export const EPISODE_ID_COLUMN = 'episode.id' as const;
export const RULE_ID_COLUMN = 'rule.id' as const;
/** The rule's reason for the episode's last breach; empty when the rule has no reason template. */
export const EPISODE_REASON_COLUMN = 'reason' as const;
/**
 * The table's duration (first to latest event), as text ("4 min"): worded like the table's
 * duration format (largest unit, no decimals), because the chart's hover cannot format query
 * columns.
 */
export const EPISODE_DURATION_COLUMN = 'duration' as const;

/** Columns the hover and the click popover list besides the rule, in this order. */
export const EPISODE_EXTRA_COLUMNS = [
  EPISODE_ID_COLUMN,
  EPISODE_STATE_COLUMN,
  EPISODE_RECOVERED_COLUMN,
  EPISODE_DURATION_COLUMN,
  EPISODE_REASON_COLUMN,
] as const;

/** Every column the hover lists, in its order: the extras, then the rule. */
export const EPISODE_TOOLTIP_COLUMNS = [...EPISODE_EXTRA_COLUMNS, RULE_ID_COLUMN] as const;

/**
 * The chart's hover titles each value with its column name, so the annotations also carry a copy
 * of each column under a name worded for people. The click popover maps them back.
 */
export const EPISODE_DISPLAY_COLUMNS: Readonly<Record<string, string>> = {
  [EPISODE_ID_COLUMN]: 'Alert ID',
  [EPISODE_STATE_COLUMN]: 'Status',
  [EPISODE_RECOVERED_COLUMN]: 'Ended at',
  [EPISODE_DURATION_COLUMN]: 'Duration',
  [EPISODE_REASON_COLUMN]: 'Reason',
  [RULE_ID_COLUMN]: 'Rule',
};

/** The display name of the rule column, which titles the annotation's text. */
export const RULE_DISPLAY_COLUMN = EPISODE_DISPLAY_COLUMNS[RULE_ID_COLUMN];

/** `EPISODE_EXTRA_COLUMNS` under their display names. */
export const EPISODE_DISPLAY_EXTRA_COLUMNS: readonly string[] = EPISODE_EXTRA_COLUMNS.map(
  (column) => EPISODE_DISPLAY_COLUMNS[column]
);

/** `EPISODE_TOOLTIP_COLUMNS` under their display names. */
export const EPISODE_DISPLAY_TOOLTIP_COLUMNS: readonly string[] = [
  ...EPISODE_DISPLAY_EXTRA_COLUMNS,
  RULE_DISPLAY_COLUMN,
];

/** Gives the extras read from a click their column names back, keeping their order. */
export const restoreEpisodeColumnNames = (
  extras: Record<string, unknown>
): Record<string, unknown> => {
  const columnByDisplayName = Object.fromEntries(
    Object.entries(EPISODE_DISPLAY_COLUMNS).map(([column, display]) => [display, column])
  );
  return Object.fromEntries(
    Object.entries(extras).map(([name, value]) => [columnByDisplayName[name] ?? name, value])
  );
};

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

/**
 * The largest unit the duration reaches once rounded, as a whole number: "45 s", "4 min", "3 h".
 * Each unit starts where the unit below it would round up to it (59.5 s is "1 min", not "60 s").
 */
const DURATION_UNITS: ReadonlyArray<readonly [size: number, unit: string, from: number]> = [
  [86_400_000, 'd', 86_400_000 - 3_600_000 / 2],
  [3_600_000, 'h', 3_600_000 - 60_000 / 2],
  [60_000, 'min', 60_000 - 1_000 / 2],
];

const formatDurationEsql = (ms: string): string => {
  const inUnit = (size: number, unit: string) =>
    `CONCAT(TO_STRING(TO_LONG(ROUND(${ms} / ${size}.0))), " ${unit}")`;
  return `CASE(${DURATION_UNITS.map(
    ([size, unit, from]) => `${ms} >= ${from}, ${inUnit(size, unit)}`
  ).join(', ')}, ${inUnit(1000, 's')})`;
};

interface EpisodesQueryParams {
  readonly spaceId: string;
  /** Only these rules' episodes; every rule of the space when left out. */
  readonly ruleIds?: readonly string[];
  /** Keeps the latest episodes only. */
  readonly limit?: number;
}

/**
 * The alerts table's episodes of a space (one row per episode, with its first and latest event,
 * duration, status and reason), plus the columns the annotations draw from. Lens adds the chart's
 * time range, so an episode that started before the range starts at its beginning.
 */
export const buildEpisodesQuery = ({ spaceId, ruleIds, limit }: EpisodesQueryParams): string => {
  const query = buildEpisodesBaseQuery(spaceId, ruleIds ? { ruleIds } : undefined);
  // prettier-ignore
  query
    .pipe(`EVAL ${EPISODE_RECOVERED_COLUMN} = CASE(\`${EPISODE_STATE_COLUMN}\` == "inactive", ${EPISODE_END_COLUMN})`)
    // The table's duration is in milliseconds; the annotations show it as text
    .pipe(`EVAL ${EPISODE_DURATION_COLUMN} = ${formatDurationEsql(EPISODE_DURATION_COLUMN)}`);
  if (limit !== undefined) {
    query.pipe(`SORT ${EPISODE_START_COLUMN} DESC`).pipe(`LIMIT ${limit}`);
  }
  return query
    .keep(
      EPISODE_ID_COLUMN,
      RULE_ID_COLUMN,
      EPISODE_STATE_COLUMN,
      EPISODE_START_COLUMN,
      EPISODE_END_COLUMN,
      EPISODE_RECOVERED_COLUMN,
      EPISODE_DURATION_COLUMN,
      EPISODE_REASON_COLUMN
    )
    .print('basic');
};

/** The episodes query with the display copies of the columns the hover lists. */
export const buildEpisodesDisplayQuery = (params: EpisodesQueryParams): string =>
  `${buildEpisodesQuery(params)}\n| EVAL ${Object.entries(EPISODE_DISPLAY_COLUMNS)
    .map(([column, display]) => `\`${display}\` = \`${column}\``)
    .join(', ')}`;
