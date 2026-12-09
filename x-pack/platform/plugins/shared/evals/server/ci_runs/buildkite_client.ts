/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  BUILDKITE_ON_DEMAND_PIPELINE_SLUG,
  BUILDKITE_ORG_SLUG,
  CI_RUN_TRIGGERED_FROM,
  ciRunSettingsFromEnv,
  fromBuildkiteBranch,
  toRunOutcomeState,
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
const PIPELINE_PATH = `/organizations/${BUILDKITE_ORG_SLUG}/pipelines/${BUILDKITE_ON_DEMAND_PIPELINE_SLUG}`;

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
  page?: number;
  perPage?: number;
  state?: CiRunStateFilter;
}

export interface BuildkiteClient {
  getAccessToken: () => Promise<BuildkiteAccessToken>;
  createBuild: (params: CreateBuildParams) => Promise<BuildkiteBuild>;
  listBuilds: (params?: ListBuildsParams) => Promise<BuildkiteBuild[]>;
  getBuild: (buildNumber: number) => Promise<BuildkiteBuild>;
  listAnnotations: (buildNumber: number) => Promise<BuildkiteAnnotation[]>;
  cancelBuild: (buildNumber: number) => Promise<BuildkiteBuild>;
}

/** Client for the on-demand evals pipeline, authenticated with the caller's own token. */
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
      request<BuildkiteBuild>(`${PIPELINE_PATH}/builds`, {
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
    listBuilds: ({ page = 1, perPage = 30, state } = {}) => {
      const query = new URLSearchParams({ page: String(page), per_page: String(perPage) });
      if (state) {
        query.set('state', state);
      }
      return request<BuildkiteBuild[]>(`${PIPELINE_PATH}/builds?${query.toString()}`);
    },
    getBuild: (buildNumber) => request<BuildkiteBuild>(`${PIPELINE_PATH}/builds/${buildNumber}`),
    listAnnotations: (buildNumber) =>
      request<BuildkiteAnnotation[]>(
        `${PIPELINE_PATH}/builds/${buildNumber}/annotations?per_page=100`
      ),
    cancelBuild: (buildNumber) =>
      request<BuildkiteBuild>(`${PIPELINE_PATH}/builds/${buildNumber}/cancel`, { method: 'PUT' }),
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

export const toCiRunSummary = (build: BuildkiteBuild): CiRunSummary => {
  const ref = fromBuildkiteBranch(build.branch);
  const settings = ciRunSettingsFromEnv(build.env);
  // Listed builds include their jobs, so a failed build's outcome can be refined per model.
  const outcomeState = build.jobs
    ? toRunOutcomeState(build.state, toBuildSuites(build, settings.suite_ids).suites)
    : build.state;
  return {
    number: build.number,
    id: build.id,
    web_url: build.web_url,
    state: build.state,
    outcome_state: outcomeState,
    branch: build.branch,
    ...(build.commit && COMMIT_SHA_PATTERN.test(build.commit) ? { commit: build.commit } : {}),
    ...(ref.type === 'pull_request' ? { pull_request: ref.number } : {}),
    message: build.message,
    created_at: build.created_at,
    started_at: build.started_at ?? undefined,
    finished_at: build.finished_at ?? undefined,
    creator: build.creator?.name,
    triggered_by: build.meta_data?.triggered_by,
    source: build.meta_data?.triggered_from === CI_RUN_TRIGGERED_FROM ? 'evals-ui' : 'buildkite',
    suite_ids: settings.suite_ids,
    model_groups: settings.model_groups,
    settings,
  };
};

/** Summary plus the build's steps grouped by suite and model, with recorded failure details. */
export const toCiRunDetail = (
  build: BuildkiteBuild,
  annotations: BuildkiteAnnotation[] = []
): CiRunDetail => {
  const summary = toCiRunSummary(build);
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
