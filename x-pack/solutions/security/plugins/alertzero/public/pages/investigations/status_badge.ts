/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueueStatus } from './queue_state';

/** Open is the blue pill and Closed the gray one, wherever a status shows as a badge. */
export const STATUS_COLORS: Readonly<Record<QueueStatus, 'primary' | 'default'>> = Object.freeze({
  open: 'primary',
  closed: 'default',
});
