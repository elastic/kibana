/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment';
import type { KibanaExecutionContext } from '@kbn/core/public';
import type { LensXYOverlayDatum, LensXYOverlayProvider } from '@kbn/lens-common';
import {
  EPISODE_ANNOTATIONS,
  EPISODE_END_COLUMN,
  EPISODE_RECOVERED_COLUMN,
  EPISODE_START_COLUMN,
  EPISODE_DISPLAY_COLUMNS,
  EPISODE_DISPLAY_TOOLTIP_COLUMNS,
  buildEpisodesQuery,
  type EpisodeAnnotationKind,
} from '../../../common/alert_episode_annotations';
import {
  ALERT_EPISODES_OVERLAY_PROVIDER_ID,
  ALERT_EPISODES_OVERLAY_TITLE,
  ALERT_EPISODES_REQUEST_DESCRIPTION,
  ALERT_EPISODE_ENDS_OVERLAY_TITLE,
  ALERT_EPISODE_STARTS_OVERLAY_TITLE,
  MAX_OVERLAY_POINTS,
} from './constants';
import {
  EPISODE_KIND_KEY,
  getOverlayEpisodeClick,
  type EpisodeClick,
} from './annotation_click_action';
import { getLayerSources, matchRulesBySource, type RuleSource } from './match_rules_by_source';

const isDashboard = (executionContext?: KibanaExecutionContext): boolean =>
  executionContext?.type === 'dashboard';

const ENDED_AT_FORMAT = 'MMM D, YYYY @ HH:mm:ss.SSS';

/** Adds the columns the hover lists, under the names worded for people; the dates read as text. */
const withDisplayColumns = (row: LensXYOverlayDatum): LensXYOverlayDatum => ({
  ...row,
  ...Object.fromEntries(
    Object.entries(EPISODE_DISPLAY_COLUMNS).map(([column, display]) => {
      const value = row[column];
      return [
        display,
        column === EPISODE_RECOVERED_COLUMN && typeof value === 'string'
          ? moment(value).format(ENDED_AT_FORMAT)
          : value,
      ];
    })
  ),
});

/** Tags each row with the annotation it is drawn as, so a click can tell ranges from markers. */
const tagRows = (
  rows: readonly LensXYOverlayDatum[],
  kind: EpisodeAnnotationKind
): LensXYOverlayDatum[] =>
  rows.map((row) => ({ ...withDisplayColumns(row), [EPISODE_KIND_KEY]: kind }));

interface CreateAlertEpisodesOverlayProviderParams {
  /** Read on every chart load; must be synchronous, so the caller caches it. */
  readonly isEnabled: () => boolean;
  readonly listRules: (signal: AbortSignal) => Promise<readonly RuleSource[]>;
  readonly getSpaceId: () => Promise<string>;
  readonly onEpisodesClick: (click: EpisodeClick) => void;
}

/**
 * Creates the Lens XY overlay provider that draws alert episodes on dashboard charts, ES|QL and data
 * view alike. It draws what the library group draws (a shaded range per episode, and markers where
 * it started and ended) from the same query, and a click opens the same popover.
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

    const { rows } = await executeEsql(
      buildEpisodesQuery({ spaceId, ruleIds, limit: MAX_OVERLAY_POINTS }),
      { title: ALERT_EPISODES_OVERLAY_TITLE, description: ALERT_EPISODES_REQUEST_DESCRIPTION }
    );
    const { episode, started, ended } = EPISODE_ANNOTATIONS;

    return [
      {
        type: 'annotations',
        title: ALERT_EPISODES_OVERLAY_TITLE,
        data: tagRows(rows, 'episode'),
        timeAccessor: EPISODE_START_COLUMN,
        endTimeAccessor: EPISODE_END_COLUMN,
        label: episode.label,
        tooltipColumns: EPISODE_DISPLAY_TOOLTIP_COLUMNS,
        style: { color: episode.color },
      },
      {
        type: 'annotations',
        title: ALERT_EPISODE_STARTS_OVERLAY_TITLE,
        data: tagRows(rows, 'started'),
        timeAccessor: EPISODE_START_COLUMN,
        label: started.label,
        tooltipColumns: EPISODE_DISPLAY_TOOLTIP_COLUMNS,
        style: { color: started.color, icon: started.icon },
      },
      {
        type: 'annotations',
        title: ALERT_EPISODE_ENDS_OVERLAY_TITLE,
        // Open episodes have no recovery yet, so they have no end marker
        data: tagRows(
          rows.filter((row) => row[EPISODE_RECOVERED_COLUMN] != null),
          'ended'
        ),
        timeAccessor: EPISODE_RECOVERED_COLUMN,
        label: ended.label,
        tooltipColumns: EPISODE_DISPLAY_TOOLTIP_COLUMNS,
        style: { color: ended.color, icon: ended.icon },
      },
    ];
  },

  onAnnotationClick: ({ data }) => {
    const click = getOverlayEpisodeClick(data);
    if (click) {
      onEpisodesClick(click);
    }
  },
});
