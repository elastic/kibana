/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataStreamDefinition } from '@kbn/core-data-streams-server';
import { mappings, type MappingsDefinition } from '@kbn/es-mappings';

const queueMappings = {
  dynamic: false,
  properties: {
    '@timestamp': mappings.date(),
    queue_id: mappings.keyword(),
    bucket_minute: mappings.long(),
    bucket_start: mappings.long(),
    importance: { type: 'double' as const },
    phase_order: mappings.integer(),
    retries: mappings.integer(),
    revision_id: mappings.keyword(),
  },
} satisfies MappingsDefinition;

export type TriageQueueMappings = typeof queueMappings;

/** Registered with Core at setup; Core creates the template and the stream on the first write. */
export const triageQueueDataStream: DataStreamDefinition<TriageQueueMappings> = {
  name: '.nightshift-detection_engine-triage-queue',
  version: 1,
  hidden: true,
  template: {
    priority: 500,
    lifecycle: { data_retention: '30d' },
    mappings: queueMappings,
  },
};
