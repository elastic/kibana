/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALERT_EPISODE_STATUS } from '@kbn/alerting-v2-schemas';
import type { AlertEpisodeStatus } from '@kbn/alerting-v2-schemas';

/**
 * How identity treats an event of each alerting v2 episode status. Exhaustive, so a status added
 * to `AlertEpisodeStatus` fails to compile until it is classified here. A status the map does not
 * know at runtime, such as a stale or cast value, makes `resolveIdentity` return `none`.
 * - `open`: a signal of its series continues it.
 * - `inactive`: a breached primary signal of its series opens a new episode of it.
 * - `pending`: it holds the series, but is neither continued nor reopened.
 */
export const STATUS_KIND: Readonly<Record<AlertEpisodeStatus, 'open' | 'inactive' | 'pending'>> = {
  [ALERT_EPISODE_STATUS.ACTIVE]: 'open',
  [ALERT_EPISODE_STATUS.RECOVERING]: 'open',
  [ALERT_EPISODE_STATUS.INACTIVE]: 'inactive',
  [ALERT_EPISODE_STATUS.PENDING]: 'pending',
};
