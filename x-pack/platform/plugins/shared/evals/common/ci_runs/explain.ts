/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';

export const EVALS_CI_RUN_EXPLAIN_URL = '/internal/evals/ci_runs/{buildNumber}/_explain' as const;

/** What to explain: the whole run, one suite × model, or one step of it. */
export const CI_RUN_EXPLAIN_SCOPES = ['run', 'cell', 'shard'] as const;
export type CiRunExplainScope = (typeof CI_RUN_EXPLAIN_SCOPES)[number];

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/;

/**
 * What a model-level explanation is about: why its steps failed (logs, no scores) or how its
 * scores compare with the baseline (scores, no logs). Without one, it covers both.
 */
export const CI_RUN_EXPLAIN_FOCUSES = ['failures', 'scores'] as const;
export type CiRunExplainFocus = (typeof CI_RUN_EXPLAIN_FOCUSES)[number];

export const ciRunExplainRequestSchema = lazySchema(() =>
  z.object({
    scope: z.enum(CI_RUN_EXPLAIN_SCOPES),
    suite_id: z.string().min(1).max(256).regex(ID_PATTERN).optional(),
    connector_id: z.string().min(1).max(256).regex(ID_PATTERN).optional(),
    job_id: z.string().min(1).max(64).regex(ID_PATTERN).optional(),
    focus: z.enum(CI_RUN_EXPLAIN_FOCUSES).optional(),
    /** AI connector to explain with; defaults to the explanation model. */
    ai_connector_id: z.string().min(1).max(256).optional(),
    /** Skip the cached explanation and generate a new one. */
    refresh: z.boolean().optional(),
  })
);

export type CiRunExplainRequest = z.infer<typeof ciRunExplainRequestSchema>;

export const CI_RUN_OUTCOMES = [
  'passed',
  'failed',
  'partially_failed',
  'canceled',
  'in_progress',
] as const;

export const CI_RUN_CAUSES = [
  'none',
  'model_quality',
  'test_assertion',
  'infrastructure',
  'rate_limited',
  'auth',
  'timeout',
  'unknown',
] as const;

export const CI_RUN_CONFIDENCE = ['low', 'medium', 'high'] as const;

export interface CiRunExplanation {
  outcome: (typeof CI_RUN_OUTCOMES)[number];
  /** One sentence. */
  headline: string;
  /** Two or three sentences. */
  summary: string;
  cause: (typeof CI_RUN_CAUSES)[number];
  /** Short quotes from logs or scores backing the explanation. */
  evidence: string[];
  next_steps: string[];
  confidence: (typeof CI_RUN_CONFIDENCE)[number];
}

export const EVALS_CI_RUNS_BASELINE_URL = '/internal/evals/ci_runs/_baseline' as const;

export const ciRunBaselineQuerySchema = lazySchema(() =>
  z.object({
    suite_id: z.string().min(1).max(256).regex(ID_PATTERN),
    model_id: z.string().min(1).max(256).regex(ID_PATTERN),
  })
);

/** The scheduled run on `main` a suite × model is compared with. */
export interface CiRunBaseline {
  execution_id: string;
  schedule: 'daily' | 'weekly';
  build_number?: number;
  build_url?: string;
  created_at?: string;
}

export interface CiRunBaselineResponse {
  baseline: CiRunBaseline | null;
}

/** Model id as it appears at the end of an execution id (`bk-…::suite::model`). */
export const toExecutionModelId = (executionId: string): string | undefined =>
  executionId.split('::').at(-1);

export interface CiRunExplainResponse {
  explanation: CiRunExplanation;
  /** The (redacted) context the model was given, reused to continue in a chat. */
  context: string;
  ai_connector: { id: string; name: string };
  generated_at: string;
  cached: boolean;
}
