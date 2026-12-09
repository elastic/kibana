/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  BUILDKITE_ORG_SLUG,
  CI_PIPELINE_SLUGS,
  CI_RUN_TRIGGERED_FROM,
  DEFAULT_CI_PIPELINE,
  ciRunSettingsFromEnv,
  fromBuildkiteBranch,
  toRunOutcomeState,
  type CiPipelineId,
  type CiRunDetail,
  type CiRunJob,
  type CiRunStateFilter,
  type CiRunSummary,
} from '../../common/ci_runs/ci_runs';
import { fetchWithTimeout, type FetchImpl } from './fetch_with_timeout';
import { parseResultLinks, type BuildkiteAnnotation } from './result_links';
import { toCiRunSuites } from './run_results';

const BUILDKITE_API_URL = 'https://api.buildkite.com/v2';
const REQUEST_TIMEOUT_MS = 15_000;
const toPipelinePath = (pipeline: CiPipelineId): string =>
  `/organizations/${BUILDKITE_ORG_SLUG}/pipelines/${CI_PIPELINE_SLUGS[pipeline]}`;
const ON_DEMAND_PATH = toPipelinePath('on_demand');

export class BuildkiteApiError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'BuildkiteApiError';
  }
}

export interface BuildkiteJob {
  id: string;
  type: string;
  name?: string | null;
  label?: string | null;
  step_key?: string | null;
  state?: string | null;
  web_url?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
}

export interface BuildkiteBuild {
  id: string;
  number: number;
  web_url: string;
  state: string;
  branch: string;
  /** `HEAD` until Buildkite resolves the branch to a commit. */
  commit?: string;
  message: string;
  created_at?: string;
  started_at?: string | null;
  finished_at?: string | null;
  creator?: { name?: string; email?: string } | null;
  env?: Record<string, string>;
  meta_data?: Record<string, string>;
  jobs?: BuildkiteJob[];
}

export interface BuildkiteAccessToken {
  scopes: string[];
  user?: { name?: string; email?: string };
}

export interface CreateBuildParams {
  branch: string;
  message: string;
  env: Record<string, string>;
  metaData: Record<string, string>;
}

export interface ListBuildsParams {
  pipeline?: CiPipelineId;
  page?: number;
  perPage?: number;
  state?: CiRunStateFilter;
}

export interface BuildkiteClient {
  getAccessToken: () => Promise<BuildkiteAccessToken>;
  createBuild: (params: CreateBuildParams) => Promise<BuildkiteBuild>;
  listBuilds: (params?: ListBuildsParams) => Promise<BuildkiteBuild[]>;
  getBuild: (buildNumber: number, pipeline?: CiPipelineId) => Promise<BuildkiteBuild>;
  listAnnotations: (buildNumber: number, pipeline?: CiPipelineId) => Promise<BuildkiteAnnotation[]>;
  cancelBuild: (buildNumber: number) => Promise<BuildkiteBuild>;
}

/**
 * Client for the evals pipelines, authenticated with the caller's own token. Builds are only
 * created and canceled on the on-demand pipeline; the others are read-only.
 */
export const createBuildkiteClient = ({
  token,
  fetchImpl = fetch,
}: {
  token: string;
  fetchImpl?: FetchImpl;
}): BuildkiteClient => {
  const request = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
    const response = await fetchWithTimeout(
      fetchImpl,
      `${BUILDKITE_API_URL}${path}`,
      {
        ...init,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          ...init.headers,
        },
      },
      REQUEST_TIMEOUT_MS
    );

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      let message = body;
      try {
        message = (JSON.parse(body) as { message?: string }).message ?? body;
      } catch {
        // Non-JSON error body; keep the raw text.
      }
      throw new BuildkiteApiError(response.status, message || response.statusText);
    }

    return (await response.json()) as T;
  };

  return {
    getAccessToken: async () => {
      const { scopes, user } = await request<{
        scopes?: string[];
        user?: { name?: string; email?: string };
      }>('/access-token');
      return { scopes: scopes ?? [], ...(user ? { user } : {}) };
    },
    createBuild: ({ branch, message, env, metaData }) =>
      request<BuildkiteBuild>(`${ON_DEMAND_PATH}/builds`, {
        method: 'POST',
        body: JSON.stringify({
          commit: 'HEAD',
          branch,
          message,
          env,
          meta_data: metaData,
          ignore_pipeline_branch_filters: true,
        }),
      }),
    listBuilds: ({ pipeline = DEFAULT_CI_PIPELINE, page = 1, perPage = 30, state } = {}) => {
      const query = new URLSearchParams({ page: String(page), per_page: String(perPage) });
      if (state) {
        query.set('state', state);
      }
      return request<BuildkiteBuild[]>(`${toPipelinePath(pipeline)}/builds?${query.toString()}`);
    },
    getBuild: (buildNumber, pipeline = DEFAULT_CI_PIPELINE) =>
      request<BuildkiteBuild>(`${toPipelinePath(pipeline)}/builds/${buildNumber}`),
    listAnnotations: (buildNumber, pipeline = DEFAULT_CI_PIPELINE) =>
      request<BuildkiteAnnotation[]>(
        `${toPipelinePath(pipeline)}/builds/${buildNumber}/annotations?per_page=100`
      ),
    cancelBuild: (buildNumber) =>
      request<BuildkiteBuild>(`${ON_DEMAND_PATH}/builds/${buildNumber}/cancel`, { method: 'PUT' }),
  };
};

const toCiRunJob = ({
  id,
  name,
  label,
  step_key: stepKey,
  state,
  web_url: webUrl,
  started_at: startedAt,
  finished_at: finishedAt,
}: BuildkiteJob): CiRunJob => ({
  id,
  label: name ?? label ?? stepKey ?? id,
  state: state ?? 'unknown',
  ...(webUrl ? { web_url: webUrl } : {}),
  ...(startedAt ? { started_at: startedAt } : {}),
  ...(finishedAt ? { finished_at: finishedAt } : {}),
});

const COMMIT_SHA_PATTERN = /^[0-9a-f]{40}$/;

const toBuildSuites = (
  build: BuildkiteBuild,
  suiteIds: string[],
  annotations: BuildkiteAnnotation[] = []
) =>
  toCiRunSuites({
    suiteIds,
    jobs: (build.jobs ?? []).filter(({ type }) => type === 'script').map(toCiRunJob),
    metaData: build.meta_data,
    resultLinks: parseResultLinks(annotations),
    buildState: build.state,
  });

const EIS_CONNECTOR_PREFIX = 'eis-';

/** A connector id from a step label as the model group it came from, e.g. `eis/openai-gpt-6-sol`. */
const toModelGroup = (connectorId: string): string =>
  connectorId.startsWith(EIS_CONNECTOR_PREFIX)
    ? `eis/${connectorId.slice(EIS_CONNECTOR_PREFIX.length)}`
    : connectorId;

/**
 * One build as a run. Scheduled and PR builds set suites and models per step, not on the build,
 * so those come from the step labels when the build env doesn't name them.
 */
export const toCiRunSummary = (
  build: BuildkiteBuild,
  pipeline: CiPipelineId = DEFAULT_CI_PIPELINE
): CiRunSummary => {
  const ref = fromBuildkiteBranch(build.branch);
  const settings = ciRunSettingsFromEnv(build.env);
  const suites = build.jobs ? toBuildSuites(build, settings.suite_ids).suites : undefined;
  // Listed builds include their jobs, so a failed build's outcome can be refined per model.
  const outcomeState = suites ? toRunOutcomeState(build.state, suites) : build.state;
  const suiteIds =
    settings.suite_ids.length > 0
      ? settings.suite_ids
      : (suites ?? []).map(({ suite_id: suiteId }) => suiteId);
  const modelGroups =
    settings.model_groups.length > 0
      ? settings.model_groups
      : Array.from(
          new Set(
            (suites ?? []).flatMap(({ cells }) =>
              cells.map(({ connector_id: connectorId }) => toModelGroup(connectorId))
            )
          )
        );
  const prNumber = Number(build.env?.GITHUB_PR_NUMBER);
  const pullRequest =
    ref.type === 'pull_request'
      ? ref.number
      : Number.isInteger(prNumber) && prNumber > 0
        ? prNumber
        : undefined;

  return {
    pipeline,
    number: build.number,
    id: build.id,
    web_url: build.web_url,
    state: build.state,
    outcome_state: outcomeState,
    branch: build.branch,
    ...(build.commit && COMMIT_SHA_PATTERN.test(build.commit) ? { commit: build.commit } : {}),
    ...(pullRequest ? { pull_request: pullRequest } : {}),
    message: build.message,
    created_at: build.created_at,
    started_at: build.started_at ?? undefined,
    finished_at: build.finished_at ?? undefined,
    creator: build.creator?.name,
    triggered_by: build.meta_data?.triggered_by,
    source: build.meta_data?.triggered_from === CI_RUN_TRIGGERED_FROM ? 'evals-ui' : 'buildkite',
    suite_ids: suiteIds,
    model_groups: modelGroups,
    settings,
  };
};

/** Summary plus the build's steps grouped by suite and model, with recorded failure details. */
export const toCiRunDetail = (
  build: BuildkiteBuild,
  annotations: BuildkiteAnnotation[] = [],
  pipeline: CiPipelineId = DEFAULT_CI_PIPELINE
): CiRunDetail => {
  const summary = toCiRunSummary(build, pipeline);
  const { suites, otherJobs } = toBuildSuites(build, summary.suite_ids, annotations);
  return { ...summary, suites, other_jobs: otherJobs };
};

/** Whether `build` was started by the caller, from this UI or directly in Buildkite. */
export const isOwnBuild = (
  build: BuildkiteBuild,
  { kibanaUsername, buildkiteEmail }: { kibanaUsername: string; buildkiteEmail?: string }
): boolean =>
  build.meta_data?.triggered_by === kibanaUsername ||
  (Boolean(buildkiteEmail) &&
    build.creator?.email?.toLowerCase() === buildkiteEmail?.toLowerCase());
