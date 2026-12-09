/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';

/** Feature flag that turns on on-demand suite runs; off unless the deployment enables it. */
/**
 * Judge CI uses when neither the run nor the suite sets one. It mirrors `evaluationConnectorId`
 * in the kbn-evals Vault config, which Kibana can't read, so keep the two in sync.
 */
export const CI_DEFAULT_JUDGE = 'eis-zai-glm-5-2';

/** Dashboard of pass rate, durations and failures for the evals Buildkite pipelines. */
export const EVALS_PIPELINE_HEALTH_DASHBOARD_URL =
  'https://buildkite-stats.elastic.dev/app/dashboards#/view/5c3a1989-8ae3-4f40-9ff7-ca39b7137c45';

export const EVALS_ON_DEMAND_RUNS_FLAG = 'evals.onDemandRuns.enabled' as const;

export const EVALS_CI_RUNS_URL = '/internal/evals/ci_runs' as const;
export const EVALS_CI_RUN_URL = '/internal/evals/ci_runs/{buildNumber}' as const;
export const EVALS_CI_RUN_CANCEL_URL = '/internal/evals/ci_runs/{buildNumber}/_cancel' as const;
export const EVALS_CI_RUNS_SUITES_URL = '/internal/evals/ci_runs/suites' as const;
export const EVALS_CI_RUNS_TOKEN_URL = '/internal/evals/ci_runs/token' as const;
export const EVALS_CI_RUNS_MODELS_URL = '/internal/evals/ci_runs/models' as const;

export const BUILDKITE_ORG_SLUG = 'elastic' as const;
export const BUILDKITE_ON_DEMAND_PIPELINE_SLUG = 'kibana-evals-on-demand-llm-evals' as const;

/** Evals pipelines the UI shows. Only on-demand builds can be started or canceled from it. */
export const CI_PIPELINE_IDS = ['on_demand', 'pr', 'daily', 'weekly'] as const;
export type CiPipelineId = (typeof CI_PIPELINE_IDS)[number];

export const CI_PIPELINE_SLUGS: Record<CiPipelineId, string> = {
  on_demand: BUILDKITE_ON_DEMAND_PIPELINE_SLUG,
  pr: 'kibana-evals-pr-llm-evals',
  daily: 'kibana-evals-daily-llm-evals',
  weekly: 'kibana-evals-weekly-llm-evals',
};

export const DEFAULT_CI_PIPELINE: CiPipelineId = 'on_demand';

export const ciPipelineQuerySchema = lazySchema(() =>
  z.object({ pipeline: z.enum(CI_PIPELINE_IDS).optional() })
);
export const BUILDKITE_REQUIRED_SCOPES = ['read_builds', 'write_builds'] as const;
/** Scopes the token form is prefilled with; `read_pipelines` lets users browse the pipeline too. */
export const BUILDKITE_TOKEN_SCOPES = ['read_builds', 'write_builds', 'read_pipelines'] as const;

/** Buildkite's new-token form, prefilled with a description and scopes (the org is picked by hand). */
export const BUILDKITE_NEW_TOKEN_URL = `https://buildkite.com/user/api-access-tokens/new?${[
  `description=${encodeURIComponent('Kibana Evals UI')}`,
  ...BUILDKITE_TOKEN_SCOPES.map((scope) => `scopes[]=${scope}`),
].join('&')}`;

/** Build meta-data that marks builds started from the Evals UI. */
export const CI_RUN_TRIGGERED_FROM = 'evals-ui' as const;

export const CI_RUN_LIMITS = {
  maxSuites: 3,
  maxModelGroups: 5,
  maxRepetitions: 5,
  maxConcurrency: 20,
  maxSpaceIds: 10,
  maxTokenLength: 256,
  maxTitleLength: 200,
} as const;

/**
 * Values end up inside double-quoted YAML scalars that `buildkite-agent pipeline upload`
 * interpolates (see `on_demand.sh`), so quotes, backslashes, `$`, backticks and newlines
 * are rejected rather than escaped.
 */
const SAFE_FREE_TEXT = /^[^"'\\$`\r\n]+$/;
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/;
const BRANCH_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const SLACK_CHANNEL_PATTERN = /^[#@]?[A-Za-z0-9._-]+$/;
const BUILD_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const idSchema = lazySchema(() => z.string().min(1).max(256).regex(ID_PATTERN));

const branchSchema = lazySchema(() =>
  z
    .string()
    .min(1)
    .max(256)
    .regex(BRANCH_PATTERN)
    .refine((value) => !value.includes('..'), { message: 'Branch must not contain ".."' })
);

export const ciRunRefSchema = lazySchema(() =>
  z.discriminatedUnion('type', [
    z.object({ type: z.literal('branch'), branch: branchSchema }),
    z.object({ type: z.literal('pull_request'), number: z.number().int().min(1).max(10_000_000) }),
  ])
);

export type CiRunRef = z.infer<typeof ciRunRefSchema>;

export const ciRunRequestSchema = lazySchema(() =>
  z.object({
    ref: ciRunRefSchema,
    /** Build title in Buildkite; defaults to the suites and models. */
    title: z
      .string()
      .trim()
      .min(1)
      .max(CI_RUN_LIMITS.maxTitleLength)
      .regex(/^[^\r\n]+$/)
      .optional(),
    suite_ids: z.array(idSchema).min(1).max(CI_RUN_LIMITS.maxSuites),
    model_groups: z.array(idSchema).min(1).max(CI_RUN_LIMITS.maxModelGroups),
    judge_connector_id: idSchema.optional(),
    grep: z.string().min(1).max(512).regex(SAFE_FREE_TEXT).optional(),
    repetitions: z.number().int().min(1).max(CI_RUN_LIMITS.maxRepetitions).optional(),
    concurrency: z.number().int().min(1).max(CI_RUN_LIMITS.maxConcurrency).optional(),
    space_ids: z
      .array(z.string().min(1).max(256).regex(ID_PATTERN))
      .min(1)
      .max(CI_RUN_LIMITS.maxSpaceIds)
      .optional(),
    kibana_build_id: z.string().regex(BUILD_ID_PATTERN).optional(),
    slack_channel: z.string().min(1).max(128).regex(SLACK_CHANNEL_PATTERN).optional(),
  })
);

export type CiRunRequest = z.infer<typeof ciRunRequestSchema>;

export const saveCiTokenRequestSchema = lazySchema(() =>
  z.object({
    token: z
      .string()
      .trim()
      .min(1)
      .max(CI_RUN_LIMITS.maxTokenLength)
      // Token formats differ (API tokens vs `bk` OAuth tokens); it only goes in an Authorization
      // header, so any visible ASCII works as long as there's no whitespace or control character.
      .regex(/^[\x21-\x7E]+$/, 'The token must be a single line without spaces.'),
  })
);

export type SaveCiTokenRequest = z.infer<typeof saveCiTokenRequestSchema>;

export const ciSuitesQuerySchema = lazySchema(() =>
  z.object({
    ref: branchSchema.optional(),
    pull_request: z.coerce.number().int().min(1).max(10_000_000).optional(),
  })
);

export const ciRunParamsSchema = lazySchema(() =>
  z.object({
    buildNumber: z.coerce.number().int().min(1).max(100_000_000),
  })
);

export const CI_RUN_STATE_FILTERS = [
  'running',
  'scheduled',
  'passed',
  'failed',
  'canceled',
] as const;

export type CiRunStateFilter = (typeof CI_RUN_STATE_FILTERS)[number];

export const ciRunsListQuerySchema = lazySchema(() =>
  z.object({
    pipeline: z.enum(CI_PIPELINE_IDS).optional(),
    scope: z.enum(['mine', 'all']).optional(),
    state: z.enum(CI_RUN_STATE_FILTERS).optional(),
    suite_id: z.string().min(1).max(256).optional(),
    page: z.coerce.number().int().min(1).max(100).optional(),
  })
);

export interface CiSuite {
  id: string;
  name: string;
  description?: string;
  tags: string[];
  default_model_groups: string[];
  weekly_model_groups: string[];
  default_judge?: string;
  /** Judges pinned per shard; the pipeline uses them over the run's judge for those shards. */
  shard_judges: Array<{ shard_id: string; judge: string }>;
}

export interface CiSuitesResponse {
  ref: string;
  suites: CiSuite[];
}

/** A model the on-demand pipeline can run, derived from an EIS inference connector. */
export interface CiModel {
  name: string;
  /** Pipeline model group, e.g. `eis/openai-gpt-5.4` (`EVAL_MODEL_GROUPS`). */
  model_group: string;
  /** Connector id CI creates for the model, used for the judge (`EVAL_CONNECTOR_ID`). */
  connector_id: string;
}

export interface CiModelsResponse {
  models: CiModel[];
}

export interface CiTokenStatusResponse {
  configured: boolean;
  updated_at?: string;
}

export type CiRunState =
  | 'creating'
  | 'scheduled'
  | 'running'
  | 'passed'
  | 'failed'
  | 'blocked'
  | 'canceling'
  | 'canceled'
  | 'skipped'
  | 'not_run'
  | 'failing';

/** Where an on-demand build was started: this UI, or Buildkite directly (web form, `bk` CLI, API). */
export type CiRunSource = 'evals-ui' | 'buildkite';

/** The run settings read back from a build's env, used to show and re-run it. */
export type CiRunSettings = Omit<CiRunRequest, 'ref' | 'title'>;

export interface CiRunSummary {
  pipeline: CiPipelineId;
  number: number;
  id: string;
  web_url: string;
  /** Buildkite's build state, e.g. `failed` when any step failed. */
  state: CiRunState | string;
  /** State shown to users: `partially_failed` when the build failed but some models passed. */
  outcome_state: string;
  branch: string;
  /** Full commit SHA the build ran on, once Buildkite resolved it. */
  commit?: string;
  pull_request?: number;
  message: string;
  created_at?: string;
  started_at?: string;
  finished_at?: string;
  creator?: string;
  triggered_by?: string;
  source: CiRunSource;
  suite_ids: string[];
  model_groups: string[];
  settings: CiRunSettings;
}

/** One Buildkite job of a run, e.g. a suite's eval step. */
export interface CiRunJob {
  id: string;
  label: string;
  state: string;
  web_url?: string;
  started_at?: string;
  finished_at?: string;
}

/** One eval step: a suite run against one model, optionally limited to one shard. */
export interface CiRunShard extends CiRunJob {
  shard_id?: string;
  /** Judge connector the step used, and where that choice came from. */
  judge?: string;
  judge_source?: 'shard' | 'run' | 'suite' | 'ci_default';
  /** Tail of the eval run log, recorded by `run_suite.sh` when the step fails. */
  failure_log?: string;
}

/** A link to an experiment the build exported, on the Kibana that received its scores. */
export interface CiRunResultLink {
  suite_id: string;
  /** Model id as it appears in the execution id, e.g. `openai-gpt-5.6-sol`. */
  model?: string;
  shard_id?: string;
  url: string;
}

/** Every step of one suite against one model (one per shard for sharded suites). */
export interface CiRunCell {
  /** Connector id the step ran the suite against (`EVAL_PROJECT`). */
  connector_id: string;
  state: string;
  shards: CiRunShard[];
  /** Execution id the step's scores are exported under, once the step has recorded it. */
  execution_id?: string;
  /** Experiment links the step posted, pointing at the Kibana that received the scores. */
  result_links: CiRunResultLink[];
}

export interface CiRunSuiteResult {
  suite_id: string;
  /** Worst state across the suite's steps; `waiting` until its steps are created. */
  state: string;
  cells: CiRunCell[];
  /** Failure triage summary posted for the suite (Slack-style markdown). */
  triage?: string;
}

export interface CiRunDetail extends CiRunSummary {
  suites: CiRunSuiteResult[];
  /** Steps that aren't a suite's eval steps: pre-build, Kibana build, fanout, notifications. */
  other_jobs: CiRunJob[];
}

export interface CiRunsListResponse {
  runs: CiRunSummary[];
  page: number;
  /** Whether Buildkite has another page of builds. */
  has_more: boolean;
}

export const TERMINAL_CI_RUN_STATES: ReadonlySet<string> = new Set([
  'passed',
  'failed',
  'partially_failed',
  'canceled',
  'skipped',
  'not_run',
]);

/**
 * Run state as shown to users: a failed build where some models passed is `partially_failed`,
 * since Buildkite marks the whole build failed when any step fails.
 */
export const toRunOutcomeState = (
  state: string,
  suites: ReadonlyArray<{ cells: ReadonlyArray<{ state: string }> }>
): string => {
  if (state !== 'failed') return state;
  const anyPassed = suites.some(({ cells }) =>
    cells.some((cell) => cell.state === 'passed' || cell.state === 'partially_failed')
  );
  return anyPassed ? 'partially_failed' : state;
};

export const toBuildkiteBranch = (ref: CiRunRef): string =>
  ref.type === 'pull_request' ? `refs/pull/${ref.number}/head` : ref.branch;

const PULL_REQUEST_BRANCH = /^refs\/pull\/(\d+)\/head$/;

export const fromBuildkiteBranch = (branch: string): CiRunRef => {
  const match = PULL_REQUEST_BRANCH.exec(branch);
  return match ? { type: 'pull_request', number: Number(match[1]) } : { type: 'branch', branch };
};

const splitList = (value: string | undefined): string[] =>
  value
    ? value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
    : [];

const toOptionalNumber = (value: string | undefined): number | undefined => {
  const parsed = value ? Number(value) : NaN;
  return Number.isInteger(parsed) ? parsed : undefined;
};

/** Reads the run settings back from a build's env (the inverse of {@link buildCiRunEnv}). */
export const ciRunSettingsFromEnv = (env: Record<string, string> = {}): CiRunSettings => {
  const spaceIds = splitList(env.EVAL_SPACE_IDS);
  const repetitions = toOptionalNumber(env.EVAL_REPETITIONS);
  const concurrency = toOptionalNumber(env.EVAL_CONCURRENCY);
  return {
    suite_ids: splitList(env.EVAL_SUITE_ID),
    model_groups: splitList(env.EVAL_MODEL_GROUPS),
    ...(env.EVAL_CONNECTOR_ID ? { judge_connector_id: env.EVAL_CONNECTOR_ID } : {}),
    ...(env.EVAL_GREP ? { grep: env.EVAL_GREP } : {}),
    ...(repetitions !== undefined ? { repetitions } : {}),
    ...(concurrency !== undefined ? { concurrency } : {}),
    ...(spaceIds.length ? { space_ids: spaceIds } : {}),
    ...(env.KIBANA_BUILD_ID ? { kibana_build_id: env.KIBANA_BUILD_ID } : {}),
    ...(env.EVAL_SLACK_NOTIFICATION_CHANNEL
      ? { slack_channel: env.EVAL_SLACK_NOTIFICATION_CHANNEL }
      : {}),
  };
};

const isEisModelGroup = (modelGroup: string): boolean => modelGroup.startsWith('eis/');
const isEisConnector = (connectorId: string): boolean => connectorId.startsWith('eis-');

export interface BuildCiRunEnvOptions {
  /** Used only to fall back to a single suite's `defaultJudge` when no judge is chosen. */
  suites: Array<Pick<CiSuite, 'id' | 'default_judge'>>;
  triggeredBy: string;
}

/**
 * Maps a CI run request to the env vars read by the on-demand pipeline
 * (`.buildkite/scripts/steps/evals/on_demand.sh`).
 */
export const buildCiRunEnv = (
  request: CiRunRequest,
  { suites, triggeredBy }: BuildCiRunEnvOptions
): Record<string, string> => {
  const {
    suite_ids: suiteIds,
    model_groups: modelGroups,
    judge_connector_id: judgeConnectorId,
    grep,
    repetitions,
    concurrency,
    space_ids: spaceIds,
    kibana_build_id: kibanaBuildId,
    slack_channel: slackChannel,
  } = request;

  // On-demand runs ignore a suite's `defaultJudge`, so it's applied here for single-suite runs.
  const singleSuiteJudge =
    suiteIds.length === 1 ? suites.find(({ id }) => id === suiteIds[0])?.default_judge : undefined;
  const judge = judgeConnectorId ?? singleSuiteJudge;

  const usesEis = modelGroups.some(isEisModelGroup) || (judge ? isEisConnector(judge) : false);

  const env: Record<string, string> = {
    EVAL_SUITE_ID: suiteIds.join(','),
    EVAL_MODEL_GROUPS: modelGroups.join(','),
    EVAL_TRIGGERED_BY: triggeredBy,
  };

  if (usesEis) env.EVAL_INCLUDE_EIS_MODELS = '1';
  if (judge) env.EVAL_CONNECTOR_ID = judge;
  if (grep) env.EVAL_GREP = grep;
  if (repetitions !== undefined) env.EVAL_REPETITIONS = String(repetitions);
  if (concurrency !== undefined) env.EVAL_CONCURRENCY = String(concurrency);
  if (spaceIds?.length) env.EVAL_SPACE_IDS = spaceIds.join(',');
  if (kibanaBuildId) env.KIBANA_BUILD_ID = kibanaBuildId;
  if (slackChannel) env.EVAL_SLACK_NOTIFICATION_CHANNEL = slackChannel;

  return env;
};

export const buildCiRunMessage = (request: CiRunRequest, triggeredBy: string): string =>
  request.title ??
  `${request.suite_ids.join(', ')} on ${request.model_groups.join(', ')} (Evals UI, ${triggeredBy})`;
