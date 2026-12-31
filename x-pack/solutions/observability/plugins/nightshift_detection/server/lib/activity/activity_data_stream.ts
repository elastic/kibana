/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataStreamDefinition } from '@kbn/core-data-streams-server';
import type { MappingsDefinition } from '@kbn/es-mappings';
import { mappings } from '@kbn/es-mappings';

/** The hidden data stream every run's activity entries go to. */
export const ACTIVITY_DATA_STREAM = '.nightshift-detection_engine-activity';

/**
 * Strict, so an entry with a field nobody mapped is refused instead of stored unsearchable. Objects
 * repeat it, since `mappings.object` defaults to `dynamic: false`. The triager and cost fields are
 * mapped before anything fills them, to keep `version` bumps rare.
 */
const activityMappings = {
  dynamic: 'strict',
  properties: {
    '@timestamp': mappings.date(),
    space_id: mappings.keyword(),
    run_id: mappings.keyword(),
    sequence: mappings.integer(),
    step: mappings.keyword(),
    action: mappings.keyword(),
    message: mappings.text(),
    strategy: mappings.keyword(),
    signal_group_hash: mappings.keyword(),
    event_id: mappings.keyword(),
    rule_id: mappings.keyword(),
    window: mappings.object({
      dynamic: 'strict',
      properties: { from: mappings.date(), to: mappings.date() },
    }),
    count: mappings.integer(),
    notes: mappings.text(),
    triager: mappings.object({
      dynamic: 'strict',
      properties: {
        case_kind: mappings.keyword(),
        instructions_version: mappings.keyword(),
        shipped_instructions_version: mappings.keyword(),
        answer: mappings.object({ enabled: false, properties: {} }),
        corrections: mappings.text(),
      },
    }),
    cost: mappings.object({
      dynamic: 'strict',
      properties: {
        model: mappings.keyword(),
        prompt_tokens: mappings.long(),
        cached_tokens: mappings.long(),
        completion_tokens: mappings.long(),
        usd: { type: 'double' as const },
      },
    }),
  },
} satisfies MappingsDefinition;

/** The stream's mappings, typing the documents Core's data stream client writes. */
export type ActivityMappings = typeof activityMappings;

/** Registered with Core at setup; Core creates the template and the stream on the first write. */
export const activityDataStream: DataStreamDefinition<typeof activityMappings> = {
  name: ACTIVITY_DATA_STREAM,
  version: 2,
  hidden: true,
  template: {
    priority: 500,
    lifecycle: { data_retention: '30d' },
    mappings: activityMappings,
  },
};
