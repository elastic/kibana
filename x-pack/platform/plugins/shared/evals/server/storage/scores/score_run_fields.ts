/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvaluationScoreDocument, IngestScoresRequestBody } from '@kbn/evals-common';

export const DEFAULT_SUITE_ID = 'unknown-suite';

export type ScoreRunFields = Pick<
  EvaluationScoreDocument,
  '@timestamp' | 'experiment_id' | 'experiment_name' | 'space_ids' | 'metadata'
>;

/**
 * The fields every document of one ingest request shares, whether it is a score, a turn
 * score or a transcript: the experiment, the spaces and the run metadata.
 */
export const toScoreRunFields = (
  request: IngestScoresRequestBody,
  timestamp: string,
  spaceIds: string[]
): ScoreRunFields => ({
  '@timestamp': timestamp,
  experiment_id: request.experiment_id,
  experiment_name: request.experiment_name,
  space_ids: spaceIds,
  metadata: {
    execution_id: request.metadata.execution_id ?? request.experiment_id,
    ...(request.metadata.suite_id != null && { suite_id: request.metadata.suite_id }),
    total_repetitions: request.metadata.total_repetitions,
    hostname: request.metadata.hostname,
    ...(request.metadata.git != null && {
      git: {
        branch: request.metadata.git.branch ?? null,
        commit_sha: request.metadata.git.commit_sha ?? null,
      },
    }),
    ...(request.metadata.ci != null && { ci: request.metadata.ci }),
  },
});
