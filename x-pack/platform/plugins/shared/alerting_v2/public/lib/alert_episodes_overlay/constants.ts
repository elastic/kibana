/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

/** Namespaced ID of the overlay provider; Lens rejects a second provider with the same ID. */
export const ALERT_EPISODES_OVERLAY_PROVIDER_ID = 'alertingV2.alertEpisodes' as const;

/** Columns of the episodes query that the overlay reads. */
export const EPISODE_START_COLUMN = 'started_at' as const;
export const EPISODE_RECOVERED_COLUMN = 'recovered_at' as const;
/** The recovery time, or now while the episode is still open. */
export const EPISODE_END_COLUMN = 'ended_at' as const;
/** `ongoing` or `recovered`. */
export const EPISODE_STATE_COLUMN = 'episode_state' as const;
export const EPISODE_ID_COLUMN = 'episode.id' as const;
export const RULE_ID_COLUMN = 'rule.id' as const;

/** Lens draws at most this many rows per overlay and drops the rest. */
export const MAX_OVERLAY_POINTS = 1000;

export const ALERT_EPISODES_OVERLAY_TITLE = i18n.translate(
  'xpack.alertingV2.alertEpisodesOverlay.title',
  { defaultMessage: 'Alert episodes' }
);

export const ALERT_EPISODE_STARTS_OVERLAY_TITLE = i18n.translate(
  'xpack.alertingV2.alertEpisodesOverlay.startsTitle',
  { defaultMessage: 'Alert episode starts' }
);

/** Danger red: ranges at 10% so bars stay readable, start markers solid. */
export const EPISODE_RANGE_COLOR = '#BD271E1A';
export const EPISODE_START_COLOR = '#BD271E';
export const EPISODE_START_ICON = 'alert';

export const ALERT_EPISODES_REQUEST_DESCRIPTION = i18n.translate(
  'xpack.alertingV2.alertEpisodesOverlay.requestDescription',
  {
    defaultMessage:
      'This request queries Elasticsearch for the start and end of each alert episode drawn on the chart.',
  }
);
