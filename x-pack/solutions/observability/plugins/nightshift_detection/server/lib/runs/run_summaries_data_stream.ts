/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataStreamDefinition } from '@kbn/core-data-streams-server';
import type { MappingsDefinition } from '@kbn/es-mappings';
import { mappings } from '@kbn/es-mappings';

/** The hidden data stream every run's summary goes to. */
export const RUN_SUMMARIES_DATA_STREAM = '.nightshift-detection_engine-run_summaries';

/**
 * Strict like the activity log, objects included. The Phase 3/4 counts are mapped before anything
 * fills them, to keep `version` bumps rare; `outcomes` is keyed by outcome names that land with
 * #2080, so it is stored and never searched.
 */
const runSummaryMappings = {
  dynamic: 'strict',
  properties: {
    '@timestamp': mappings.date(),
    run_id: mappings.keyword(),
    space_id: mappings.keyword(),
    started_at: mappings.date(),
    duration_ms: mappings.long(),
    status: mappings.keyword(),
    error: mappings.text(),
    strategies: mappings.object({
      dynamic: 'strict',
      properties: {
        id: mappings.keyword(),
        from: mappings.date(),
        to: mappings.date(),
        signals: mappings.long(),
        breached: mappings.long(),
        skipped_minutes: mappings.long(),
        notes: mappings.text(),
        error: mappings.text(),
      },
    }),
    outcomes: mappings.object({ enabled: false, properties: {} }),
    published_signals: mappings.long(),
    triage_waiting: mappings.long(),
    triage_stop: mappings.keyword(),
    events: mappings.object({
      dynamic: 'strict',
      properties: { opened: mappings.long(), changed: mappings.long(), closed: mappings.long() },
    }),
    judge: mappings.object({
      dynamic: 'strict',
      properties: { calls: mappings.long(), template_fallbacks: mappings.long() },
    }),
    tokens: mappings.object({
      dynamic: 'strict',
      properties: {
        prompt_tokens: mappings.long(),
        cached_tokens: mappings.long(),
        completion_tokens: mappings.long(),
      },
    }),
    cost: mappings.object({
      dynamic: 'strict',
      properties: { usd: { type: 'double' as const } },
    }),
  },
} satisfies MappingsDefinition;

/** The stream's mappings, typing the documents Core's data stream client writes. */
export type RunSummaryMappings = typeof runSummaryMappings;

/** Registered with Core at setup; Core creates the template and the stream on the first write. */
export const runSummariesDataStream: DataStreamDefinition<RunSummaryMappings> = {
  name: RUN_SUMMARIES_DATA_STREAM,
  version: 2,
  hidden: true,
  template: {
    priority: 500,
    lifecycle: { data_retention: '14d' },
    mappings: runSummaryMappings,
  },
};
