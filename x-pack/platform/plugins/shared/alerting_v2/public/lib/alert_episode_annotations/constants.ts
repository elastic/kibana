/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

/** Namespaced ID of the overlay provider; Lens rejects a second provider with the same ID. */
export const ALERT_EPISODES_OVERLAY_PROVIDER_ID = 'alertingV2.alertEpisodes' as const;

/* Columns, labels and colours shared with the library group: common/alert_episode_annotations.ts */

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

export const ALERT_EPISODE_ENDS_OVERLAY_TITLE = i18n.translate(
  'xpack.alertingV2.alertEpisodesOverlay.endsTitle',
  { defaultMessage: 'Alert episode ends' }
);

export const ALERT_EPISODES_REQUEST_DESCRIPTION = i18n.translate(
  'xpack.alertingV2.alertEpisodesOverlay.requestDescription',
  {
    defaultMessage:
      'This request queries Elasticsearch for the start and end of each alert episode drawn on the chart.',
  }
);
