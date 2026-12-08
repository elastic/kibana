/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaExecutionContext } from '@kbn/core/public';
import type { LensXYOverlayDatum, LensXYOverlayProvider } from '@kbn/lens-common';
import {
  ALERT_EPISODES_OVERLAY_PROVIDER_ID,
  ALERT_EPISODES_OVERLAY_TITLE,
  ALERT_EPISODES_REQUEST_DESCRIPTION,
  ALERT_EPISODE_STARTS_OVERLAY_TITLE,
  EPISODE_END_COLUMN,
  EPISODE_ID_COLUMN,
  EPISODE_RANGE_COLOR,
  EPISODE_START_COLOR,
  EPISODE_START_COLUMN,
  EPISODE_START_ICON,
  EPISODE_STATE_COLUMN,
  RULE_ID_COLUMN,
} from './constants';
import { getEpisodesQuery } from './episodes_query';
import { getLayerSources, matchRulesBySource, type RuleSource } from './match_rules_by_source';

/** The episodes a click hit, and the time span that covers them. */
export interface EpisodesClick {
  readonly episodeIds: readonly string[];
  readonly timeRange: { readonly from: string; readonly to: string };
}

const TOOLTIP_COLUMNS = [EPISODE_ID_COLUMN, EPISODE_STATE_COLUMN];

const isString = (value: unknown): value is string => typeof value === 'string';

const isDashboard = (executionContext?: KibanaExecutionContext): boolean =>
  executionContext?.type === 'dashboard';

const getRuleLabel = (row: LensXYOverlayDatum): string => String(row[RULE_ID_COLUMN]);

const toMs = (value: unknown): number => Date.parse(String(value));

/** Builds the click result from the clicked rows; undefined when none carries an episode id. */
const toEpisodesClick = (rows: readonly LensXYOverlayDatum[]): EpisodesClick | undefined => {
  const episodeIds = [...new Set(rows.map((row) => row[EPISODE_ID_COLUMN]).filter(isString))];
  if (episodeIds.length === 0) {
    return undefined;
  }
  const starts = rows.map((row) => toMs(row[EPISODE_START_COLUMN])).filter(Number.isFinite);
  const ends = rows.map((row) => toMs(row[EPISODE_END_COLUMN])).filter(Number.isFinite);
  const from = Math.min(...starts);
  const to = Math.max(...ends, ...starts);
  return {
    episodeIds,
    timeRange: { from: new Date(from).toISOString(), to: new Date(to).toISOString() },
  };
};

interface CreateAlertEpisodesOverlayProviderParams {
  /** Read on every chart load; must be synchronous, so the caller caches it. */
  readonly isEnabled: () => boolean;
  readonly listRules: (signal: AbortSignal) => Promise<readonly RuleSource[]>;
  readonly getSpaceId: () => Promise<string>;
  readonly onEpisodesClick: (click: EpisodesClick) => void;
}

/**
 * Creates the Lens XY overlay provider that draws alert episodes on dashboard charts, ES|QL and data
 * view alike: a shaded range per episode and a marker where it started.
 */
export const createAlertEpisodesOverlayProvider = ({
  isEnabled,
  listRules,
  getSpaceId,
  onEpisodesClick,
}: CreateAlertEpisodesOverlayProviderParams): LensXYOverlayProvider => ({
  id: ALERT_EPISODES_OVERLAY_PROVIDER_ID,

  isApplicable: ({ executionContext }, layer) =>
    isEnabled() && isDashboard(executionContext) && getLayerSources(layer).size > 0,

  fetchOverlay: async ({ layer, executeEsql, abortSignal }) => {
    const [rules, spaceId] = await Promise.all([listRules(abortSignal), getSpaceId()]);
    const ruleIds = matchRulesBySource(layer, rules);
    if (ruleIds.length === 0) {
      return undefined;
    }

    const { rows } = await executeEsql(getEpisodesQuery({ spaceId, ruleIds }), {
      title: ALERT_EPISODES_OVERLAY_TITLE,
      description: ALERT_EPISODES_REQUEST_DESCRIPTION,
    });

    return [
      {
        type: 'annotations',
        title: ALERT_EPISODES_OVERLAY_TITLE,
        data: rows,
        timeAccessor: EPISODE_START_COLUMN,
        endTimeAccessor: EPISODE_END_COLUMN,
        label: getRuleLabel,
        tooltipColumns: TOOLTIP_COLUMNS,
        style: { color: EPISODE_RANGE_COLOR },
      },
      {
        type: 'annotations',
        title: ALERT_EPISODE_STARTS_OVERLAY_TITLE,
        data: rows,
        timeAccessor: EPISODE_START_COLUMN,
        label: getRuleLabel,
        tooltipColumns: TOOLTIP_COLUMNS,
        style: { color: EPISODE_START_COLOR, icon: EPISODE_START_ICON },
      },
    ];
  },

  onAnnotationClick: ({ data }) => {
    const click = toEpisodesClick(data);
    if (click) {
      onEpisodesClick(click);
    }
  },
});
