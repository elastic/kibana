/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema, type TypeOf } from '@kbn/config-schema';

/**
 * WARNING: Do not modify the existing versioned schema(s) below, instead define a new version (ex: 2, 3, 4).
 * This is required to support zero-downtime upgrades and rollbacks. See https://github.com/elastic/kibana/issues/155764.
 *
 * As you add a new schema version, don't forget to change latestTaskStateSchema variable to reference the latest schema.
 * For example, changing stateSchemaByVersion[1].schema to stateSchemaByVersion[2].schema.
 */
export const stateSchemaByVersion = {
  1: {
    // A task that was created < 8.10 will go through this "up" migration
    // to ensure it matches the v1 schema.
    up: (state: Record<string, unknown>) => ({
      restartAttempts: state.restartAttempts || {},
      reinstallAttempts: state.reinstallAttempts || 0,
    }),
    schema: schema.object({
      restartAttempts: schema.recordOf(schema.string(), schema.number()),
      reinstallAttempts: schema.number(),
    }),
  },
  2: {
    // Counts the reinstalls fixing a united transform source drift apart from `reinstallAttempts`
    // (missing transforms), so one cannot exhaust the other. `reinstallRunAt`, `restartRunAt` and
    // `driftReinstallRunAt` are the earliest times (ISO strings) the next missing transforms
    // reinstall, transform restart and drift reinstall may run: a run requested before them (at
    // Kibana start or after a policy change) skips that step instead of using up one of its attempts
    up: (state: Record<string, unknown>) => ({
      restartAttempts: state.restartAttempts || {},
      reinstallAttempts: state.reinstallAttempts || 0,
      driftReinstallAttempts: state.driftReinstallAttempts || 0,
      reinstallRunAt: state.reinstallRunAt as string | undefined,
      restartRunAt: state.restartRunAt as string | undefined,
      driftReinstallRunAt: state.driftReinstallRunAt as string | undefined,
    }),
    schema: schema.object({
      restartAttempts: schema.recordOf(schema.string(), schema.number()),
      reinstallAttempts: schema.number(),
      driftReinstallAttempts: schema.number(),
      reinstallRunAt: schema.maybe(schema.string()),
      restartRunAt: schema.maybe(schema.string()),
      driftReinstallRunAt: schema.maybe(schema.string()),
    }),
  },
};

const latestTaskStateSchema = stateSchemaByVersion[2].schema;
export type LatestTaskStateSchema = TypeOf<typeof latestTaskStateSchema>;

export const emptyState: LatestTaskStateSchema = {
  restartAttempts: {},
  reinstallAttempts: 0,
  driftReinstallAttempts: 0,
};
