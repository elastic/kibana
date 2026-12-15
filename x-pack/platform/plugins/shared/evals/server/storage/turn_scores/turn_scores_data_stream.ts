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

const turnScoresMappings = {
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
        repetition_index: { type: 'integer' },
        model: scoreModelMappings,
      },
    },
    conversation: {
      type: 'object',
      properties: {
        key: { type: 'keyword' },
      },
    },
    turn: {
      type: 'object',
      properties: {
        id: { type: 'keyword' },
        index: { type: 'integer' },
        trace_ids: { type: 'keyword' },
      },
    },
    evaluator: {
      type: 'object',
      properties: {
        name: { type: 'keyword' },
        version: { type: 'keyword' },
        score: { type: 'float' },
        label: { type: 'keyword' },
        explanation: { type: 'text', index: false },
        metadata: { type: 'flattened' },
        trace_id: { type: 'keyword' },
        direction: { type: 'keyword' },
        kind: { type: 'keyword' },
        model: scoreModelMappings,
      },
    },
  },
} as unknown as MappingsDefinition;

/** Scores of individual turns, kept as long as the example scores they drill down from. */
export const turnScoresDataStreamDefinition: DataStreamDefinition<MappingsDefinition> = {
  name: EvaluationIndices.TURN_SCORES,
  version: 1,
  hidden: true,
  template: {
    lifecycle: {
      data_retention: '90d',
    },
    settings: {
      refresh_interval: '5s',
    },
    mappings: turnScoresMappings,
  },
};
