/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TypeOf } from '@kbn/config-schema';
import { schema } from '@kbn/config-schema';

const MAX_WATERMARK_LENGTH = 64;

/** Sanitizes a persisted watermark string, dropping non-strings and values exceeding schema maxLength. */
export const sanitizeWatermark = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length <= MAX_WATERMARK_LENGTH ? value : undefined;

/** Sanitizes a persisted non-negative integer tick counter, defaulting corrupt values to 0. */
export const sanitizeCounter = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;

export const stateSchemaByVersion = {
  1: {
    // Migrates the pre-versioned `{ previousStartedAt }` state. The value is a
    // wall-clock run start, not a data position; Phase 3 changes what is written
    // but the carried-over value is a safe starting point either way.
    // Prefer an existing eventWatermark: Task Manager re-runs every `up` from
    // `stateVersion` through latest, so v1.up must be idempotent on v1 state.
    up: (state: Record<string, unknown>) => ({
      eventWatermark:
        typeof state.eventWatermark === 'string'
          ? state.eventWatermark
          : typeof state.previousStartedAt === 'string'
            ? state.previousStartedAt
            : undefined,
    }),
    schema: schema.object({
      eventWatermark: schema.maybe(schema.string({ maxLength: MAX_WATERMARK_LENGTH })),
    }),
  },
  2: {
    // Adds stuckTicks: counts consecutive ticks in which nextWatermark did not
    // advance. After STUCK_TICK_LIMIT ticks, the dispatcher force-records terminal
    // `unmatched` docs for the blocking alerts and advances.
    up: (state: Record<string, unknown>) => ({
      eventWatermark: sanitizeWatermark(state.eventWatermark),
      stuckTicks: sanitizeCounter(state.stuckTicks),
    }),
    schema: schema.object({
      eventWatermark: schema.maybe(schema.string({ maxLength: MAX_WATERMARK_LENGTH })),
      stuckTicks: schema.number({ defaultValue: 0, min: 0 }),
    }),
  },
  3: {
    // Adds backoffTicks: counts consecutive transient halts (`aborted` or
    // `commit_failed`) independently of `stuckTicks` to drive `runAt` backoff.
    // Adds windowShrinkLevel: how many times alert scan timeouts halved the scan window.
    // Adds transientFailingSince / lastTransientHaltAt: start and latest halt of the
    // current transient-failure streak, which gates the staleness horizon clamp.
    up: (state: Record<string, unknown>) => ({
      eventWatermark: sanitizeWatermark(state.eventWatermark),
      stuckTicks: sanitizeCounter(state.stuckTicks),
      backoffTicks: sanitizeCounter(state.backoffTicks),
      windowShrinkLevel: sanitizeCounter(state.windowShrinkLevel),
      transientFailingSince: sanitizeWatermark(state.transientFailingSince),
      lastTransientHaltAt: sanitizeWatermark(state.lastTransientHaltAt),
    }),
    schema: schema.object({
      eventWatermark: schema.maybe(schema.string({ maxLength: MAX_WATERMARK_LENGTH })),
      stuckTicks: schema.number({ defaultValue: 0, min: 0 }),
      backoffTicks: schema.number({ defaultValue: 0, min: 0 }),
      windowShrinkLevel: schema.number({ defaultValue: 0, min: 0 }),
      transientFailingSince: schema.maybe(schema.string({ maxLength: MAX_WATERMARK_LENGTH })),
      lastTransientHaltAt: schema.maybe(schema.string({ maxLength: MAX_WATERMARK_LENGTH })),
    }),
  },
};

const latestTaskStateSchema = stateSchemaByVersion[3].schema;
export type LatestTaskStateSchema = TypeOf<typeof latestTaskStateSchema>;
