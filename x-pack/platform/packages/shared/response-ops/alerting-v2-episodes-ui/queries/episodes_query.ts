/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComposerQuery } from '@elastic/esql';
import { escapeStringValue } from '@kbn/esql-utils';
import {
  applyFilterState,
  buildEpisodesBaseQuery,
  type EpisodesFilterOptions,
  type EpisodesFilterState,
} from '@kbn/alerting-v2-common-queries';
import type { AlertEpisode as BaseAlertEpisode } from '@kbn/alerting-v2-schemas';
import type { SnoozeCondition, SnoozeConditionOperator } from '@kbn/response-ops-alerts-apis/types';
import { HISTOGRAM_EPISODE_LIMIT } from '../constants';

export type { EpisodesFilterState, EpisodesSortState } from '@kbn/alerting-v2-common-queries';

/**
 * Extension of the base AlertEpisode type with client-only capability flags
 * used to differentiate source alert rows from v2 episode rows.
 * These fields are never set by the v2 pipeline.
 */
export interface AlertEpisode extends BaseAlertEpisode {
  /**
   * Whether the row supports v2 episode actions (ack, assign, snooze). Source
   * alert rows set this to `false`; v2 episodes default to `true`.
   */
  supports_actions?: boolean;
  /**
   * Whether the row supports the v2 episode timeline/events flyout. Source
   * alert rows set this to `false` (they use a simpler fields flyout);
   * v2 episodes default to `true`.
   */
  supports_timeline?: boolean;
  /**
   * Rule name embedded from the source alert document. Used as a display fallback
   * when the rules API cannot resolve the name (e.g. due to RBAC restrictions).
   * V2 episodes never set this — they always resolve via the rules cache.
   */
  'rule.name'?: string;
  /**
   * Human-readable rule type name from the alert document (e.g. "Custom threshold").
   * Only set for source alert rows; v2 episodes never set this.
   */
  rule_category?: string;
  /**
   * Human-readable description of why the alert fired, from the alert document.
   * Only set for source alert rows; v2 episodes never set this.
   */
  reason?: string;
  /**
   * Identifies which `EpisodeDataSource` produced this row. Undefined for rows
   * from the v2 pipeline. Stamped on source rows by the list fetch (and by
   * `fetchEpisodesFromSource`).
   */
  source_id?: string;
  /**
   * Opaque context attached by the data source, consumed only by that source's
   * action extensions. The framework never reads this field.
   */
  source_action_context?: unknown;
  /**
   * Whether the source alert is indefinitely muted at the rule level.
   * Only set for source alert rows; native episodes never use this.
   */
  is_muted?: boolean;
  /**
   * Whether the source alert is currently flapping.
   * Only set for source alert rows; native episodes never use this.
   */
  is_flapping?: boolean;
  /**
   * Conditions that lift the current snooze before its expiry. Only set for source
   * alert rows; native episodes cannot evaluate snooze conditions yet.
   */
  snooze_conditions?: SnoozeCondition[];
  snooze_condition_operator?: SnoozeConditionOperator;
  /**
   * Flattened grouping object (e.g. `{ 'host.name': 'web-01' }`).
   * Used to render grouping tags on source alert rows. Native episodes never set this.
   */
  source_grouping?: Record<string, unknown>;
  /**
   * Ids of the maintenance windows the alert was created under.
   * Only set for source alert rows; native episodes never set this yet.
   */
  maintenance_window_ids?: string[];
  /**
   * Rule tags stored on the source alert document when it was written.
   * Only set for source alert rows; native episodes read rule tags from the rule.
   */
  source_rule_tags?: string[];
  /**
   * Extra top-level source fields requested for client-side grouping (e.g. `host.name` or
   * `kibana.alert.rule.consumer`). Only set on source alert rows when extra `_source` fields
   * are requested.
   */
  custom_fields?: Record<string, unknown>;
}

/** True when the row came from an additional episode data source, not the v2 pipeline. */
export const isSourceEpisode = (episode: AlertEpisode): boolean => episode.source_id != null;

/**
 * Native v2 rules always include `kind`. Source adapters omit it so a source-stamped
 * episode whose rule was loaded from the v2 API can still take the v2 flyout path.
 */
export const isNativeV2Rule = (rule: { kind?: unknown }): boolean => rule.kind != null;

/** V2 episodes leave `supports_actions` unset; source alert rows set it to `false`. */
export const episodeSupportsActions = (episode: AlertEpisode): boolean =>
  episode.supports_actions !== false;

/** V2 episodes leave `supports_timeline` unset; source alert rows set it to `false`. */
export const episodeSupportsTimeline = (episode: AlertEpisode): boolean =>
  episode.supports_timeline !== false;

/**
 * Builds an ES|QL query that computes six KPI counts in a single STATS pass.
 * Uses indicator EVALs (CASE-based 0/1 columns) so all aggregations can share
 * one STATS command without sub-queries.
 *
 * Counts: active_alerts, firing_rules, assigned_to_me, unassigned, acknowledged, snoozed.
 */
export const buildEpisodesKpisQuery = (
  spaceId: string,
  currentUserUid?: string,
  filterState?: EpisodesFilterState,
  filterOptions?: EpisodesFilterOptions
): string => {
  const query = buildEpisodesBaseQuery(spaceId, filterState);

  if (filterState) {
    applyFilterState(query, filterState, filterOptions);
  }

  // Indicator columns — null for distinct count, 1/0 for sum-based counts.
  // When there's no current user (anonymous/proxy-authenticated), nothing can be
  // "assigned to me", so the indicator is always 0.
  // prettier-ignore
  query
    .pipe`EVAL _active_rule_id = CASE(\`episode.status\` == "active", \`rule.id\`, null)`
    .pipe(
      currentUserUid
        ? `EVAL _assigned_to_me = CASE(last_assignee_uid == ${escapeStringValue(currentUserUid)}, 1, 0)`
        : `EVAL _assigned_to_me = 0`
    )
    .pipe`EVAL _is_unassigned  = CASE(last_assignee_uid IS NULL, 1, 0)`
    .pipe`EVAL _is_acked       = CASE(last_ack_action == "ack", 1, 0)`
    .pipe`EVAL _is_snoozed     = CASE(last_snooze_action == "snooze" AND (snoozed_until IS NULL OR TO_DATETIME(snoozed_until) > NOW()), 1, 0)`
    .pipe`STATS
      alerts_count   = COUNT(*),
      firing_rules   = COUNT_DISTINCT(_active_rule_id),
      assigned_to_me = SUM(_assigned_to_me),
      unassigned     = SUM(_is_unassigned),
      acknowledged   = SUM(_is_acked),
      snoozed        = SUM(_is_snoozed)`;

  return query.print('basic');
};

/**
 * Builds a lightweight ESQL query for histogram data.
 * Returns only the fields needed for overlap counting; no SORT.
 * Time range is applied by the caller via executeEsqlQuery's input.timeRange.
 */
export const buildEpisodesHistogramQuery = (
  spaceId: string,
  filterState?: EpisodesFilterState,
  breakdownField?: string,
  filterOptions?: EpisodesFilterOptions
): ComposerQuery => {
  const query = buildEpisodesBaseQuery(spaceId, filterState);

  if (filterState) {
    applyFilterState(query, filterState, filterOptions);
  }

  const keepFields = [
    ...new Set(
      ['first_timestamp', 'last_timestamp', 'episode.status', breakdownField].filter(
        (f): f is string => Boolean(f)
      )
    ),
  ];

  return query.keep(...(keepFields as [string, ...string[]])).limit(HISTOGRAM_EPISODE_LIMIT);
};
