/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Mappings of the run metadata shared by the turn-scores and transcripts streams. */
export const runMetadataMappings = {
  type: 'object',
  properties: {
    execution_id: { type: 'keyword' },
    suite_id: { type: 'keyword' },
    total_repetitions: { type: 'integer' },
    hostname: { type: 'keyword' },
    git: {
      type: 'object',
      properties: {
        branch: { type: 'keyword' },
        commit_sha: { type: 'keyword' },
      },
    },
    ci: {
      type: 'object',
      properties: {
        build_id: { type: 'keyword' },
        job_id: { type: 'keyword' },
        build_url: { type: 'keyword' },
        pipeline_slug: { type: 'keyword' },
        pull_request: { type: 'keyword' },
        branch: { type: 'keyword' },
        commit: { type: 'keyword' },
      },
    },
  },
} as const;

export const scoreModelMappings = {
  type: 'object',
  properties: {
    id: { type: 'keyword' },
    family: { type: 'keyword' },
    provider: { type: 'keyword' },
  },
} as const;
