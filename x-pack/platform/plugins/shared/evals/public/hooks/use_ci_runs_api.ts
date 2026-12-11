/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMutation, useQuery, useQueryClient } from '@kbn/react-query';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { HttpStart } from '@kbn/core/public';
import {
  API_VERSIONS,
  EVALS_EXPERIMENTS_URL,
  type GetEvaluationExperimentsResponse,
} from '@kbn/evals-common';
import { resolveBuildExperiments } from '../pages/on_demand_runs/build_experiments';
import {
  EVALS_CI_RUNS_BASELINE_URL,
  EVALS_CI_RUN_EXPLAIN_URL,
  type CiRunBaselineResponse,
  type CiRunExplainRequest,
  type CiRunExplainResponse,
} from '../../common/ci_runs/explain';
import {
  EVALS_CI_RUNS_MODELS_URL,
  EVALS_CI_RUNS_SUITES_URL,
  EVALS_CI_RUNS_TOKEN_URL,
  EVALS_CI_RUNS_URL,
  EVALS_CI_RUN_CANCEL_URL,
  EVALS_CI_RUN_URL,
  TERMINAL_CI_RUN_STATES,
  type CiModelsResponse,
  type CiPipelineId,
  type CiRunDetail,
  type CiRunRef,
  type CiRunRequest,
  type CiRunStateFilter,
  type CiRunSummary,
  type CiRunsListResponse,
  type CiSuitesResponse,
  type CiTokenStatusResponse,
} from '../../common/ci_runs/ci_runs';
import { queryKeys } from '../query_keys';

const RUNS_POLL_INTERVAL_MS = 15_000;

export const useCiTokenStatus = () => {
  const { services } = useKibana();

  return useQuery({
    queryKey: queryKeys.ciRuns.token(),
    queryFn: async (): Promise<CiTokenStatusResponse> =>
      services.http!.get<CiTokenStatusResponse>(EVALS_CI_RUNS_TOKEN_URL, {
        version: API_VERSIONS.internal.v1,
      }),
    refetchOnWindowFocus: false,
  });
};

export const useSaveCiToken = () => {
  const { services } = useKibana();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (token: string): Promise<CiTokenStatusResponse> =>
      services.http!.put<CiTokenStatusResponse>(EVALS_CI_RUNS_TOKEN_URL, {
        body: JSON.stringify({ token }),
        version: API_VERSIONS.internal.v1,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.ciRuns.all }),
  });
};

export const useDeleteCiToken = () => {
  const { services } = useKibana();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (): Promise<CiTokenStatusResponse> =>
      services.http!.delete<CiTokenStatusResponse>(EVALS_CI_RUNS_TOKEN_URL, {
        version: API_VERSIONS.internal.v1,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.ciRuns.all }),
  });
};

const toSuitesQuery = (ref: CiRunRef): Record<string, string | number> =>
  ref.type === 'pull_request' ? { pull_request: ref.number } : { ref: ref.branch };

/** EIS models of this deployment, as the model groups and judge ids CI understands. */
export const useCiModels = () => {
  const { services } = useKibana();

  return useQuery({
    queryKey: queryKeys.ciRuns.models(),
    queryFn: async (): Promise<CiModelsResponse> =>
      services.http!.get<CiModelsResponse>(EVALS_CI_RUNS_MODELS_URL, {
        version: API_VERSIONS.internal.v1,
      }),
    refetchOnWindowFocus: false,
  });
};

/** Suites registered at `ref`; disabled until the ref is complete. */
export const useCiSuites = (ref: CiRunRef | undefined) => {
  const { services } = useKibana();
  const refKey = ref ? JSON.stringify(ref) : '';

  return useQuery({
    queryKey: queryKeys.ciRuns.suites(refKey),
    queryFn: async (): Promise<CiSuitesResponse> =>
      services.http!.get<CiSuitesResponse>(EVALS_CI_RUNS_SUITES_URL, {
        query: ref ? toSuitesQuery(ref) : {},
        version: API_VERSIONS.internal.v1,
      }),
    enabled: Boolean(ref),
    keepPreviousData: true,
    refetchOnWindowFocus: false,
    retry: false,
  });
};

export const useRunInCi = () => {
  const { services } = useKibana();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (body: CiRunRequest): Promise<CiRunSummary> =>
      services.http!.post<CiRunSummary>(EVALS_CI_RUNS_URL, {
        body: JSON.stringify(body),
        version: API_VERSIONS.internal.v1,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.ciRuns.lists() }),
  });
};

export interface CiRunsFilters {
  pipeline: CiPipelineId;
  scope: 'mine' | 'all';
  state?: CiRunStateFilter;
  suiteId?: string;
  page: number;
}

/** On-demand runs; polls while any listed run is still in progress. */
export const useCiRuns = (filters: CiRunsFilters, { enabled }: { enabled: boolean }) => {
  const { services } = useKibana();

  return useQuery({
    queryKey: queryKeys.ciRuns.list(filters),
    queryFn: async (): Promise<CiRunsListResponse> =>
      services.http!.get<CiRunsListResponse>(EVALS_CI_RUNS_URL, {
        query: {
          pipeline: filters.pipeline,
          // Only on-demand builds have an owner to match; the other pipelines list everyone's.
          scope: filters.pipeline === 'on_demand' ? filters.scope : 'all',
          page: filters.page,
          ...(filters.state ? { state: filters.state } : {}),
          ...(filters.suiteId ? { suite_id: filters.suiteId } : {}),
        },
        version: API_VERSIONS.internal.v1,
      }),
    enabled,
    keepPreviousData: true,
    refetchInterval: (data?: CiRunsListResponse) =>
      data?.runs.some(({ state }) => !TERMINAL_CI_RUN_STATES.has(state))
        ? RUNS_POLL_INTERVAL_MS
        : false,
    refetchOnWindowFocus: false,
  });
};

const fetchCiRun = (
  http: HttpStart,
  buildNumber: number,
  pipeline: CiPipelineId
): Promise<CiRunDetail> =>
  http.get<CiRunDetail>(EVALS_CI_RUN_URL.replace('{buildNumber}', String(buildNumber)), {
    query: { pipeline },
    version: API_VERSIONS.internal.v1,
  });

/** One run with its steps; polls until it finishes. */
export const useCiRun = (
  buildNumber: number,
  pipeline: CiPipelineId,
  { enabled }: { enabled: boolean }
) => {
  const { services } = useKibana();

  return useQuery({
    queryKey: queryKeys.ciRuns.detail(pipeline, buildNumber),
    queryFn: () => fetchCiRun(services.http!, buildNumber, pipeline),
    enabled,
    refetchInterval: (data?: CiRunDetail) =>
      data && !TERMINAL_CI_RUN_STATES.has(data.state) ? RUNS_POLL_INTERVAL_MS : false,
    refetchOnWindowFocus: false,
  });
};

/**
 * Resolves where a build's experiments can be opened: this Kibana's experiments list when it has
 * them, otherwise the links the build's steps posted to the Kibana that received the scores.
 */
export const useResolveBuildExperiments = () => {
  const { services } = useKibana();
  const queryClient = useQueryClient();

  return async ({ number, id, pipeline }: Pick<CiRunSummary, 'number' | 'id' | 'pipeline'>) => {
    const [detail, local] = await Promise.all([
      queryClient.fetchQuery({
        queryKey: queryKeys.ciRuns.detail(pipeline, number),
        queryFn: () => fetchCiRun(services.http!, number, pipeline),
      }),
      services.http!.get<GetEvaluationExperimentsResponse>(EVALS_EXPERIMENTS_URL, {
        query: { build_id: id, per_page: 1 },
        version: API_VERSIONS.internal.v1,
      }),
    ]);
    return resolveBuildExperiments({ localExperimentCount: local.total, detail });
  };
};

/** Asks the server to explain a run, one suite × model, or one step with AI. */
export const useExplainCiRun = () => {
  const { services } = useKibana();

  return useMutation({
    mutationFn: async ({
      buildNumber,
      pipeline,
      body,
    }: {
      buildNumber: number;
      pipeline: CiPipelineId;
      body: CiRunExplainRequest;
    }): Promise<CiRunExplainResponse> =>
      services.http!.post<CiRunExplainResponse>(
        EVALS_CI_RUN_EXPLAIN_URL.replace('{buildNumber}', String(buildNumber)),
        { query: { pipeline }, body: JSON.stringify(body), version: API_VERSIONS.internal.v1 }
      ),
  });
};

/** The latest daily or weekly run on `main` a suite × model is compared with. */
export const useCiRunBaseline = (
  { suiteId, modelId }: { suiteId: string; modelId?: string },
  { enabled }: { enabled: boolean }
) => {
  const { services } = useKibana();

  return useQuery({
    queryKey: queryKeys.ciRuns.baseline(suiteId, modelId ?? ''),
    queryFn: async (): Promise<CiRunBaselineResponse> =>
      services.http!.get<CiRunBaselineResponse>(EVALS_CI_RUNS_BASELINE_URL, {
        query: { suite_id: suiteId, model_id: modelId },
        version: API_VERSIONS.internal.v1,
      }),
    enabled: enabled && Boolean(modelId),
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: 5 * 60_000,
  });
};

export const useCancelCiRun = () => {
  const { services } = useKibana();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (buildNumber: number): Promise<CiRunSummary> =>
      services.http!.post<CiRunSummary>(
        EVALS_CI_RUN_CANCEL_URL.replace('{buildNumber}', String(buildNumber)),
        { version: API_VERSIONS.internal.v1 }
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.ciRuns.all }),
  });
};
