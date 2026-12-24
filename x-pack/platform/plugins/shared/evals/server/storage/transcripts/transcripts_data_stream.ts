/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataStreamDefinition } from '@kbn/core-data-streams-server';
import type { MappingsDefinition } from '@kbn/es-mappings';
import { EvaluationIndices } from '@kbn/evals-common';
import { runMetadataMappings, scoreModelMappings } from '../shared/run_mappings';

const transcriptsMappings = {
  properties: {
    '@timestamp': { type: 'date' },
    experiment_id: { type: 'keyword' },
    experiment_name: { type: 'keyword' },
    space_ids: { type: 'keyword' },
    metadata: runMetadataMappings,
    example: {
      type: 'object',
      properties: {
        id: { type: 'keyword' },
        index: { type: 'integer' },
        dataset: {
          type: 'object',
          properties: {
            id: { type: 'keyword' },
            name: { type: 'keyword' },
          },
        },
      },
    },
    task: {
      type: 'object',
      properties: {
        trace_id: { type: 'keyword' },
        repetition_index: { type: 'integer' },
        model: scoreModelMappings,
      },
    },
    transcript: { type: 'object', enabled: false },
    stats: {
      type: 'object',
      properties: {
        conversation_count: { type: 'integer' },
        turn_count: { type: 'integer' },
        failed_turn_count: { type: 'integer' },
        failure_phase: { type: 'keyword' },
        truncated: { type: 'boolean' },
        size_bytes: { type: 'long' },
      },
    },
  },
} as unknown as MappingsDefinition;

/** One transcript per multi-turn example and repetition, kept as long as its scores. */
export const transcriptsDataStreamDefinition: DataStreamDefinition<MappingsDefinition> = {
  name: EvaluationIndices.TRANSCRIPTS,
  version: 1,
  hidden: true,
  template: {
    lifecycle: {
      data_retention: '90d',
    },
    settings: {
      refresh_interval: '5s',
    },
    mappings: transcriptsMappings,
  },
};
