/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';

/** The lifecycle phase an investigation notification reports. */
export const notificationPhaseSchema = lazySchema(() =>
  z.enum(['started', 'completed', 'failed', 'timed_out'])
);

export type NotificationPhase = z.infer<typeof notificationPhaseSchema>;
