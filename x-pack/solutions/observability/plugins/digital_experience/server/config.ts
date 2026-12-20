/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PluginConfigDescriptor } from '@kbn/core/server';
import type { TypeOf } from '@kbn/config-schema';
import { schema } from '@kbn/config-schema';
import {
  SESSIONS_DEFAULT_CONCURRENCY,
  SESSIONS_DEFAULT_RETENTION_DAYS,
  SESSIONS_DEFAULT_RETENTION_ENABLED,
  SESSIONS_MAX_RETENTION_DAYS,
  SESSIONS_MIN_RETENTION_DAYS,
  SESSIONS_DEFAULT_FREQUENCY,
  SESSIONS_FREQUENCY_MAX_LENGTH,
  SESSIONS_MAX_CONCURRENCY,
  validateSessionsConcurrency,
  validateSessionsRetentionDays,
  validateSessionsFrequency,
} from '../common/sessions';

const digitalExperienceConfig = schema.object({
  sessions: schema.object({
    /** Allow the one-minute browser task to defer long sessions for one run. */
    adaptiveRefresh: schema.boolean({ defaultValue: true }),
    /** How often the summaries task looks for changed sessions. Longer is cheaper but staler. */
    frequency: schema.string({
      defaultValue: SESSIONS_DEFAULT_FREQUENCY,
      maxLength: SESSIONS_FREQUENCY_MAX_LENGTH,
      validate: validateSessionsFrequency,
    }),
    /**
     * How many summary queries of 5,000 sessions the task runs at once. More finishes busy windows
     * sooner, for more Elasticsearch CPU and up to about 20 MB more Kibana memory each.
     */
    concurrency: schema.number({
      defaultValue: SESSIONS_DEFAULT_CONCURRENCY,
      min: 1,
      max: SESSIONS_MAX_CONCURRENCY,
      validate: validateSessionsConcurrency,
    }),
    /**
     * How long the summaries are kept. Off unless it is turned on, so a deployment decides for
     * itself whether the summaries outlive the events they were built from.
     */
    retention: schema.object({
      enabled: schema.boolean({ defaultValue: SESSIONS_DEFAULT_RETENTION_ENABLED }),
      periodDays: schema.number({
        defaultValue: SESSIONS_DEFAULT_RETENTION_DAYS,
        min: SESSIONS_MIN_RETENTION_DAYS,
        max: SESSIONS_MAX_RETENTION_DAYS,
        validate: validateSessionsRetentionDays,
      }),
    }),
  }),
});

export const config: PluginConfigDescriptor = {
  schema: digitalExperienceConfig,
  deprecations: ({ unused }) => [unused('enabled', { level: 'warning' })],
};

export type DigitalExperienceConfig = TypeOf<typeof digitalExperienceConfig>;
