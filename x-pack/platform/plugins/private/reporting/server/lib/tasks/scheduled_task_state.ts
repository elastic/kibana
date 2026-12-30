/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';

/**
 * WARNING: Do not modify the existing versioned schema(s) below, instead define a new version (ex: 2, 3, 4).
 * This is required to support zero-downtime upgrades and rollbacks. See https://github.com/elastic/kibana/issues/155764.
 *
 * The state of a scheduled report task is empty until a run hands back or reschedules, then holds
 * the retry state and the occurrence in progress (`RenderRetryState`, `ScheduledOccurrenceState`).
 */
const stateSchemaV1 = schema.object(
  {
    unavailableRuns: schema.maybe(schema.number()),
    queued: schema.maybe(schema.boolean()),
    waitingSince: schema.maybe(schema.number()),
    firstRunAt: schema.maybe(schema.number()),
    reportId: schema.maybe(schema.string()),
    reportIndex: schema.maybe(schema.string()),
    occurrenceRunAt: schema.maybe(schema.number()),
    resumeAt: schema.maybe(schema.number()),
    unsavedFailure: schema.maybe(
      schema.object({
        code: schema.string(),
        details: schema.maybe(schema.string()),
        friendlyMessage: schema.maybe(schema.string()),
        failedAt: schema.number(),
      })
    ),
    dueRunAt: schema.maybe(schema.number()),
    searchUntil: schema.maybe(schema.number()),
    nextRunAt: schema.maybe(schema.number()),
  },
  { unknowns: 'ignore' }
);

export const scheduledTaskStateSchemaByVersion = {
  1: {
    // A task created before the state was used has an empty state.
    up: (state: Record<string, unknown>) => state,
    schema: stateSchemaV1,
  },
};
