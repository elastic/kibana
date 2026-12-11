/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TypeOf } from '@kbn/config-schema';
import { schema } from '@kbn/config-schema';
import { PAGE_SIZE } from './constants';

const cleanupSchema = schema.object({
  startedAt: schema.string(),
  cutoffs: schema.object({
    active: schema.nullable(schema.string()),
    inactive: schema.nullable(schema.string()),
  }),
  cursor: schema.nullable(schema.string()),
  page: schema.nullable(
    schema.object({
      alertIds: schema.arrayOf(schema.string(), { maxSize: PAGE_SIZE }),
      phase: schema.oneOf([schema.literal('alert_actions'), schema.literal('rule_events')]),
      esTaskId: schema.nullable(schema.string()),
    })
  ),
  alertsDeleted: schema.number(),
});

export const stateSchemaByVersion = {
  1: {
    up: (state: Record<string, unknown>) => ({
      cleanup: state.cleanup ?? null,
    }),
    schema: schema.object({
      cleanup: schema.nullable(cleanupSchema),
    }),
  },
};

const latestTaskStateSchema = stateSchemaByVersion[1].schema;
export type LatestTaskStateSchema = TypeOf<typeof latestTaskStateSchema>;
export type AlertDeletionCleanup = TypeOf<typeof cleanupSchema>;
export type AlertDeletionPage = NonNullable<AlertDeletionCleanup['page']>;
