/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@kbn/react-query';
import { isHttpFetchError } from '@kbn/core-http-browser';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { TraceFetcher, TraceSpan } from '@kbn/llm-trace-waterfall';
import {
  EVALS_EXPERIMENTS_URL,
  EVALS_EXPERIMENT_URL,
  EVALS_EXPERIMENT_SCORES_URL,
  EVALS_EXPERIMENT_DATASET_EXAMPLES_URL,
  EVALS_EXPERIMENT_EXAMPLE_DETAILS_URL,
  EVALS_EXPERIMENTS_COMPARE_URL,
  EVALS_LEADERBOARD_URL,
  EVALS_LEADERBOARD_EXAMPLES_URL,
  EVALS_EXAMPLE_SCORES_URL,
  EVALS_TRACE_URL,
  EVALS_TRACING_PROJECTS_URL,
  EVALS_TRACING_PROJECT_TRACES_URL,
  EVALS_DATASETS_URL,
  EVALS_DATASET_URL,
  EVALS_DATASET_EXAMPLES_URL,
  EVALS_DATASET_COPY_URL,
  EVALS_DATASET_EXAMPLE_URL,
  API_VERSIONS,
  type DatasetMaturity,
  type GetEvaluationDatasetsResponse,
  type GetEvaluationDatasetsRequestQuery,
  type GetEvaluationDatasetResponse,
  type CreateEvaluationDatasetRequestBodyInput,
  type CreateEvaluationDatasetResponse,
  type UpdateEvaluationDatasetRequestBodyInput,
  type UpdateEvaluationDatasetResponse,
  type DeleteEvaluationDatasetRequestQuery,
  type DeleteEvaluationDatasetResponse,
  type AddEvaluationDatasetExamplesRequestBodyInput,
  type AddEvaluationDatasetExamplesResponse,
  type CopyEvaluationDatasetRequestBodyInput,
  type CopyEvaluationDatasetResponse,
  type UpdateEvaluationDatasetExampleRequestBodyInput,
  type UpdateEvaluationDatasetExampleResponse,
  type DeleteEvaluationDatasetExampleResponse,
  type GetEvaluationExperimentsResponse,
  type GetEvaluationExperimentResponse,
  type GetEvaluationExperimentScoresResponse,
  type GetEvaluationExperimentDatasetExamplesResponse,
  type GetEvaluationExperimentExampleDetailsResponse,
  type GetExampleScoresResponse,
  type GetTraceResponse,
  type GetTracingProjectsResponse,
  type GetProjectTracesResponse,
  type CompareExperimentsResponse,
  type GetModelLeaderboardResponse,
  type GetLeaderboardExamplesResponse,
} from '@kbn/evals-common';
import { queryKeys } from '../query_keys';

const EVALS_REMOTES_URL = '/internal/evals/remotes' as const;
const getRemoteUrl = (remoteId: string) =>
  `/internal/evals/remotes/${encodeURIComponent(remoteId)}` as const;

export interface EvalsRemoteSummary {
  id: string;
  displayName: string;
  url: string;
}

export interface GetEvalsRemotesResponse {
  remotes: EvalsRemoteSummary[];
}

export interface ExperimentsListFilters {
  suiteId?: string;
  modelId?: string;
  branch?: string;
  /** Free-text term matched against experiment name or git branch. */
  search?: string;
  buildId?: string;
  datasetId?: string;
  page?: number;
  perPage?: number;
}

type DatasetSortField = NonNullable<GetEvaluationDatasetsRequestQuery['sort_field']>;
type DatasetSortOrder = NonNullable<GetEvaluationDatasetsRequestQuery['sort_order']>;

interface DatasetsListFilters {
  page?: number;
  perPage?: number;
  search?: string;
  /** Datasets must carry every tag listed here. */
  tags?: string[];
  /** Datasets must be at one of these maturity levels. */
  maturity?: DatasetMaturity[];
  sortField?: DatasetSortField;
  sortOrder?: DatasetSortOrder;
}

interface DatasetWithId {
  datasetId: string;
}

interface UpdateDatasetVariables extends DatasetWithId {
  updates: UpdateEvaluationDatasetRequestBodyInput;
}

interface AddExamplesVariables extends DatasetWithId {
  body: AddEvaluationDatasetExamplesRequestBodyInput;
}

interface CopyDatasetVariables extends DatasetWithId {
  body: CopyEvaluationDatasetRequestBodyInput;
}

interface DeleteDatasetVariables extends DatasetWithId {
  /**
   * Which outcome the confirmation the user saw described, so the server can
   * refuse the other one rather than perform it unannounced.
   */
  intent?: DeleteEvaluationDatasetRequestQuery['intent'];
}

interface ExampleWithDatasetId extends DatasetWithId {
  exampleId: string;
}

interface UpdateExampleVariables extends ExampleWithDatasetId {
  updates: UpdateEvaluationDatasetExampleRequestBodyInput;
}

const getDatasetUrl = (datasetId: string) =>
  EVALS_DATASET_URL.replace('{datasetId}', encodeURIComponent(datasetId));

const getDatasetExamplesUrl = (datasetId: string) =>
  EVALS_DATASET_EXAMPLES_URL.replace('{datasetId}', encodeURIComponent(datasetId));

const getDatasetCopyUrl = (datasetId: string) =>
  EVALS_DATASET_COPY_URL.replace('{datasetId}', encodeURIComponent(datasetId));

const getDatasetExampleUrl = (datasetId: string, exampleId: string) =>
  EVALS_DATASET_EXAMPLE_URL.replace('{datasetId}', encodeURIComponent(datasetId)).replace(
    '{exampleId}',
    encodeURIComponent(exampleId)
  );

export const useDatasets = (filters: DatasetsListFilters = {}) => {
  const { services } = useKibana();

  return useQuery({
    queryKey: queryKeys.datasets.list(filters),
    queryFn: async (): Promise<GetEvaluationDatasetsResponse> => {
      const query: Record<string, string | number | string[]> = {};
      if (filters.page) query.page = filters.page;
      if (filters.perPage) query.per_page = filters.perPage;
      if (filters.search) query.search = filters.search;
      if (filters.tags?.length) query.tags = filters.tags;
      if (filters.maturity?.length) query.maturity = filters.maturity;
      if (filters.sortField) query.sort_field = filters.sortField;
      if (filters.sortOrder) query.sort_order = filters.sortOrder;

      return services.http!.get<GetEvaluationDatasetsResponse>(EVALS_DATASETS_URL, {
        query,
        version: API_VERSIONS.internal.v1,
      });
    },
    keepPreviousData: true,
    retry: (_failureCount, error) => {
      if (isHttpFetchError(error)) {
        return !error.response?.status || error.response.status >= 500;
      }
      return true;
    },
  });
};

/**
 * Every tag in use across datasets, for offering as suggestions. Asking for one
 * dataset is enough because the tag facet comes from a global aggregation. Reusing
 * a list query's facets would be cheaper but scopes suggestions to its search term.
 */
export const useDatasetTagSuggestions = ({ enabled }: { enabled: boolean }): string[] => {
  const { services } = useKibana();

  const { data } = useQuery({
    queryKey: queryKeys.datasets.tagSuggestions(),
    queryFn: async (): Promise<GetEvaluationDatasetsResponse> => {
      return services.http!.get<GetEvaluationDatasetsResponse>(EVALS_DATASETS_URL, {
        query: { per_page: 1 },
        version: API_VERSIONS.internal.v1,
      });
    },
    enabled,
  });

  return useMemo(() => (data?.facets?.tags ?? []).map(({ value }) => value), [data?.facets?.tags]);
};

export const useDataset = (datasetId: string) => {
  const { services } = useKibana();

  return useQuery({
    queryKey: queryKeys.datasets.detail(datasetId),
    queryFn: async (): Promise<GetEvaluationDatasetResponse> => {
      return services.http!.get<GetEvaluationDatasetResponse>(getDatasetUrl(datasetId), {
        version: API_VERSIONS.internal.v1,
      });
    },
    retry: (_failureCount, error) => {
      if (isHttpFetchError(error)) {
        return !error.response?.status || error.response.status >= 500;
      }
      return true;
    },
    refetchOnWindowFocus: false,
  });
};

export const useCreateDataset = () => {
  const { services } = useKibana();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (
      body: CreateEvaluationDatasetRequestBodyInput
    ): Promise<CreateEvaluationDatasetResponse> => {
      return services.http!.post<CreateEvaluationDatasetResponse>(EVALS_DATASETS_URL, {
        body: JSON.stringify(body),
        version: API_VERSIONS.internal.v1,
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.datasets.all });
    },
  });
};

export const useUpdateDataset = () => {
  const { services } = useKibana();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      datasetId,
      updates,
    }: UpdateDatasetVariables): Promise<UpdateEvaluationDatasetResponse> => {
      return services.http!.put<UpdateEvaluationDatasetResponse>(getDatasetUrl(datasetId), {
        body: JSON.stringify(updates),
        version: API_VERSIONS.internal.v1,
      });
    },
    onSuccess: async (_response, { datasetId }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.datasets.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.datasets.detail(datasetId) }),
      ]);
    },
  });
};

export const useDeleteDataset = () => {
  const { services } = useKibana();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      datasetId,
      intent,
    }: DeleteDatasetVariables): Promise<DeleteEvaluationDatasetResponse> => {
      return services.http!.delete<DeleteEvaluationDatasetResponse>(getDatasetUrl(datasetId), {
        version: API_VERSIONS.internal.v1,
        ...(intent ? { query: { intent } } : {}),
      });
    },
    onSuccess: async () => {
      // Invalidating `datasets.all` would cover both in one call, but it is a
      // prefix of `datasets.detail`, so it would also refetch the dataset just
      // deleted, from the detail page still on screen while it redirects away.
      // That request 404s, so the stale detail entry is left to expire instead.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.datasets.lists }),
        queryClient.invalidateQueries({ queryKey: queryKeys.datasets.tagSuggestions() }),
      ]);
    },
  });
};

export const useAddExamples = () => {
  const { services } = useKibana();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      datasetId,
      body,
    }: AddExamplesVariables): Promise<AddEvaluationDatasetExamplesResponse> => {
      return services.http!.post<AddEvaluationDatasetExamplesResponse>(
        getDatasetExamplesUrl(datasetId),
        {
          body: JSON.stringify(body),
          version: API_VERSIONS.internal.v1,
        }
      );
    },
    onSuccess: async (_response, { datasetId }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.datasets.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.datasets.detail(datasetId) }),
      ]);
    },
  });
};

export const useCopyDataset = () => {
  const { services } = useKibana();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      datasetId,
      body,
    }: CopyDatasetVariables): Promise<CopyEvaluationDatasetResponse> => {
      return services.http!.post<CopyEvaluationDatasetResponse>(getDatasetCopyUrl(datasetId), {
        body: JSON.stringify(body),
        version: API_VERSIONS.internal.v1,
      });
    },
    onSuccess: async () => {
      // As with deletion, avoid refetching a detail page whose dataset is not
      // affected by this mutation. The caller navigates to the new dataset.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.datasets.lists }),
        queryClient.invalidateQueries({ queryKey: queryKeys.datasets.tagSuggestions() }),
      ]);
    },
  });
};

export const useUpdateExample = () => {
  const { services } = useKibana();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      datasetId,
      exampleId,
      updates,
    }: UpdateExampleVariables): Promise<UpdateEvaluationDatasetExampleResponse> => {
      return services.http!.put<UpdateEvaluationDatasetExampleResponse>(
        getDatasetExampleUrl(datasetId, exampleId),
        {
          body: JSON.stringify(updates),
          version: API_VERSIONS.internal.v1,
        }
      );
    },
    onSuccess: async (_response, { datasetId }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.datasets.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.datasets.detail(datasetId) }),
      ]);
    },
  });
};

export const useDeleteExample = () => {
  const { services } = useKibana();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      datasetId,
      exampleId,
    }: ExampleWithDatasetId): Promise<DeleteEvaluationDatasetExampleResponse> => {
      return services.http!.delete<DeleteEvaluationDatasetExampleResponse>(
        getDatasetExampleUrl(datasetId, exampleId),
        {
          version: API_VERSIONS.internal.v1,
        }
      );
    },
    onSuccess: async (_response, { datasetId }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.datasets.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.datasets.detail(datasetId) }),
      ]);
    },
  });
};

export const useRemotes = () => {
  const { services } = useKibana();

  return useQuery({
    queryKey: queryKeys.remotes.list(),
    queryFn: async (): Promise<GetEvalsRemotesResponse> => {
      return services.http!.get<GetEvalsRemotesResponse>(EVALS_REMOTES_URL, {
        version: API_VERSIONS.internal.v1,
      });
    },
  });
};

export const useCreateRemote = () => {
  const { services } = useKibana();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (body: { displayName: string; url: string; apiKey: string }) => {
      return services.http!.post<EvalsRemoteSummary>(EVALS_REMOTES_URL, {
        body: JSON.stringify(body),
        version: API_VERSIONS.internal.v1,
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.remotes.all });
    },
  });
};

export const useUpdateRemote = () => {
  const { services } = useKibana();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (args: {
      remoteId: string;
      updates: { displayName?: string; url?: string; apiKey?: string };
    }) => {
      return services.http!.put<EvalsRemoteSummary>(getRemoteUrl(args.remoteId), {
        body: JSON.stringify(args.updates),
        version: API_VERSIONS.internal.v1,
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.remotes.all });
    },
  });
};

export const useTestRemoteConnection = () => {
  const { services } = useKibana();

  return useMutation({
    mutationFn: async (body: {
      url?: string;
      apiKey?: string;
      remoteId?: string;
    }): Promise<{ success: boolean; statusCode: number; message?: string }> => {
      return services.http!.post('/internal/evals/remotes/_test', {
        body: JSON.stringify(body),
        version: API_VERSIONS.internal.v1,
      });
    },
  });
};

export const useDeleteRemote = () => {
  const { services } = useKibana();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (remoteId: string) => {
      return services.http!.delete<{ deleted: boolean }>(getRemoteUrl(remoteId), {
        version: API_VERSIONS.internal.v1,
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.remotes.all });
    },
  });
};

export const useEvaluationExperiments = (
  filters: ExperimentsListFilters = {},
  { enabled = true }: { enabled?: boolean } = {}
) => {
  const { services } = useKibana();

  return useQuery({
    queryKey: queryKeys.experiments.list(filters),
    enabled,
    queryFn: async (): Promise<GetEvaluationExperimentsResponse> => {
      const query: Record<string, string | number> = {};
      if (filters.suiteId) query.suite_id = filters.suiteId;
      if (filters.modelId) query.model_id = filters.modelId;
      if (filters.branch) query.branch = filters.branch;
      if (filters.search) query.search = filters.search;
      if (filters.buildId) query.build_id = filters.buildId;
      if (filters.datasetId) query.dataset_id = filters.datasetId;
      if (filters.page) query.page = filters.page;
      if (filters.perPage) query.per_page = filters.perPage;

      return services.http!.get<GetEvaluationExperimentsResponse>(EVALS_EXPERIMENTS_URL, {
        query,
        version: API_VERSIONS.internal.v1,
      });
    },
    keepPreviousData: true,
    refetchOnMount: 'always',
    retry: (_failureCount, error) => {
      if (isHttpFetchError(error)) {
        return !error.response?.status || error.response.status >= 500;
      }
      return true;
    },
  });
};

interface EvaluationExperimentOptions {
  refetchInterval?: number | false;
  enabled?: boolean;
}

export const useEvaluationExperiment = (
  experimentId: string,
  executionId?: string,
  options: EvaluationExperimentOptions = {}
) => {
  const { services } = useKibana();

  return useQuery({
    queryKey: queryKeys.experiments.detail(experimentId, executionId),
    queryFn: async (): Promise<GetEvaluationExperimentResponse> => {
      const url = EVALS_EXPERIMENT_URL.replace('{experimentId}', encodeURIComponent(experimentId));
      const query: Record<string, string> = {};
      if (executionId) {
        query.execution_id = executionId;
      }
      return services.http!.get<GetEvaluationExperimentResponse>(url, {
        query,
        version: API_VERSIONS.internal.v1,
      });
    },
    enabled: experimentId.length > 0 && (options.enabled ?? true),
    retry: (_failureCount, error) => {
      if (isHttpFetchError(error)) {
        return !error.response?.status || error.response.status >= 500;
      }
      return true;
    },
    refetchInterval: options.refetchInterval,
    refetchOnWindowFocus: false,
  });
};

export const useEvaluationExperimentScores = (experimentId: string, executionId?: string) => {
  const { services } = useKibana();

  return useQuery({
    queryKey: queryKeys.experiments.scores(experimentId, executionId),
    queryFn: async (): Promise<GetEvaluationExperimentScoresResponse> => {
      const url = EVALS_EXPERIMENT_SCORES_URL.replace(
        '{experimentId}',
        encodeURIComponent(experimentId)
      );
      const query: Record<string, string> = {};
      if (executionId) {
        query.execution_id = executionId;
      }
      return services.http!.get<GetEvaluationExperimentScoresResponse>(url, {
        query,
        version: API_VERSIONS.internal.v1,
      });
    },
  });
};

export const useCompareExperiments = (
  type: 'experiment' | 'execution',
  baselineId: string,
  targetId: string,
  repetitionPolicy?: string
) => {
  const { services } = useKibana();

  return useQuery({
    queryKey: queryKeys.experiments.compare(type, baselineId, targetId, repetitionPolicy),
    queryFn: async (): Promise<CompareExperimentsResponse> => {
      return services.http!.get<CompareExperimentsResponse>(EVALS_EXPERIMENTS_COMPARE_URL, {
        query: {
          type,
          baseline_id: baselineId,
          target_id: targetId,
          repetition_policy: repetitionPolicy,
        },
        version: API_VERSIONS.internal.v1,
      });
    },
    enabled: baselineId.length > 0 && targetId.length > 0,
    retry: (_failureCount, error) => {
      if (isHttpFetchError(error)) {
        return !error.response?.status || error.response.status >= 500;
      }
      return true;
    },
    refetchOnWindowFocus: false,
  });
};

export interface LeaderboardFilters {
  suite_ids: string[];
  from: string;
  to: string;
  branch?: string;
  pipelines?: string[];
  dataset_ids?: string[];
  include_local_runs: boolean;
  judge_model_id?: string;
  latest_runs_per_example?: number;
  min_coverage: number;
}

export const useModelLeaderboard = (filters: LeaderboardFilters) => {
  const { services } = useKibana();

  return useQuery({
    queryKey: queryKeys.leaderboard.detail(filters),
    queryFn: async (): Promise<GetModelLeaderboardResponse> =>
      services.http!.get<GetModelLeaderboardResponse>(EVALS_LEADERBOARD_URL, {
        query: { ...filters },
        version: API_VERSIONS.internal.v1,
      }),
    keepPreviousData: true,
    refetchOnWindowFocus: false,
  });
};

export type LeaderboardExamplesFilters = Omit<
  LeaderboardFilters,
  'suite_ids' | 'latest_runs_per_example' | 'min_coverage'
> & { suite_id: string; model_id: string };

/** The examples behind one model's leaderboard scores on one suite; idle while `filters` is null. */
export const useLeaderboardExamples = (filters: LeaderboardExamplesFilters | null) => {
  const { services } = useKibana();

  return useQuery({
    queryKey: queryKeys.leaderboard.examples(filters ?? {}),
    queryFn: async (): Promise<GetLeaderboardExamplesResponse> =>
      services.http!.get<GetLeaderboardExamplesResponse>(EVALS_LEADERBOARD_EXAMPLES_URL, {
        query: { ...filters },
        version: API_VERSIONS.internal.v1,
      }),
    enabled: filters !== null,
    refetchOnWindowFocus: false,
  });
};

interface ExperimentDatasetExamplesOptions {
  includePreviews?: boolean;
  refetchInterval?: number | false;
  staleTime?: number;
}

export const useExperimentDatasetExamples = (
  experimentId: string,
  datasetId: string,
  executionId?: string,
  options: ExperimentDatasetExamplesOptions = {}
) => {
  const { services } = useKibana();
  const includePreviews = options.includePreviews ?? false;

  return useQuery({
    queryKey: queryKeys.experiments.datasetExamples(
      experimentId,
      datasetId,
      executionId,
      includePreviews
    ),
    queryFn: async (): Promise<GetEvaluationExperimentDatasetExamplesResponse> => {
      const url = EVALS_EXPERIMENT_DATASET_EXAMPLES_URL.replace(
        '{experimentId}',
        encodeURIComponent(experimentId)
      ).replace('{datasetId}', encodeURIComponent(datasetId));
      const query: Record<string, string | boolean> = {};
      if (executionId) {
        query.execution_id = executionId;
      }
      if (includePreviews) {
        query.include_previews = true;
      }
      return services.http!.get<GetEvaluationExperimentDatasetExamplesResponse>(url, {
        query,
        version: API_VERSIONS.internal.v1,
      });
    },
    enabled: experimentId.length > 0 && datasetId.length > 0,
    refetchInterval: includePreviews ? false : options.refetchInterval,
    staleTime: includePreviews ? Infinity : options.staleTime,
  });
};

interface ExperimentExampleDetailsOptions {
  enabled?: boolean;
}

export const useExperimentExampleDetails = (
  experimentId: string,
  datasetId: string,
  exampleId: string,
  repetitionIndex: number,
  executionId?: string,
  options: ExperimentExampleDetailsOptions = {}
) => {
  const { services } = useKibana();

  return useQuery({
    queryKey: queryKeys.experiments.exampleDetails(
      experimentId,
      datasetId,
      exampleId,
      repetitionIndex,
      executionId
    ),
    queryFn: async (): Promise<GetEvaluationExperimentExampleDetailsResponse> => {
      const url = EVALS_EXPERIMENT_EXAMPLE_DETAILS_URL.replace(
        '{experimentId}',
        encodeURIComponent(experimentId)
      )
        .replace('{datasetId}', encodeURIComponent(datasetId))
        .replace('{exampleId}', encodeURIComponent(exampleId))
        .replace('{repetitionIndex}', String(repetitionIndex));
      const query: Record<string, string> = {};
      if (executionId) {
        query.execution_id = executionId;
      }
      return services.http!.get<GetEvaluationExperimentExampleDetailsResponse>(url, {
        query,
        version: API_VERSIONS.internal.v1,
      });
    },
    enabled:
      (options.enabled ?? false) &&
      experimentId.length > 0 &&
      datasetId.length > 0 &&
      exampleId.length > 0,
    staleTime: Infinity,
    refetchInterval: false,
  });
};

export const useExampleScores = (exampleId: string, datasetId?: string) => {
  const { services } = useKibana();

  return useQuery({
    queryKey: queryKeys.examples.scores(exampleId, datasetId),
    queryFn: async (): Promise<GetExampleScoresResponse> => {
      const url = EVALS_EXAMPLE_SCORES_URL.replace('{exampleId}', encodeURIComponent(exampleId));
      const query: Record<string, string> = {};
      if (datasetId) {
        query.dataset_id = datasetId;
      }
      return services.http!.get<GetExampleScoresResponse>(url, {
        version: API_VERSIONS.internal.v1,
        query,
      });
    },
    enabled: exampleId.length > 0,
  });
};

export const useEvalsTraceFetcher = (): TraceFetcher => {
  const { services } = useKibana();

  return useCallback(
    async (traceId: string) => {
      const trace = await services.http!.get<GetTraceResponse>(
        EVALS_TRACE_URL.replace('{traceId}', encodeURIComponent(traceId)),
        {
          version: API_VERSIONS.internal.v1,
        }
      );

      return {
        spans: (trace.spans ?? []) as TraceSpan[],
        durationMs: trace.duration_ms ?? 0,
      };
    },
    [services.http]
  );
};

interface TracingProjectsFilters {
  from?: string;
  to?: string;
  name?: string;
  page?: number;
  perPage?: number;
}

interface TracingProjectsOptions {
  refetchInterval?: number | false;
}

export const useTracingProjects = (
  filters: TracingProjectsFilters = {},
  options: TracingProjectsOptions = {}
) => {
  const { services } = useKibana();

  return useQuery({
    queryKey: queryKeys.tracing.projects(filters),
    queryFn: async (): Promise<GetTracingProjectsResponse> => {
      const query: Record<string, string | number> = {};
      if (filters.from) query.from = filters.from;
      if (filters.to) query.to = filters.to;
      if (filters.name) query.name = filters.name;
      if (filters.page) query.page = filters.page;
      if (filters.perPage) query.per_page = filters.perPage;

      return services.http!.get<GetTracingProjectsResponse>(EVALS_TRACING_PROJECTS_URL, {
        query,
        version: API_VERSIONS.internal.v1,
      });
    },
    keepPreviousData: true,
    refetchInterval: options.refetchInterval,
  });
};

interface ProjectTracesFilters {
  from?: string;
  to?: string;
  name?: string;
  sortField?: string;
  sortOrder?: string;
  page?: number;
  perPage?: number;
}

interface ProjectTracesOptions {
  refetchInterval?: number | false;
}

export const useProjectTraces = (
  projectName: string,
  filters: ProjectTracesFilters = {},
  options: ProjectTracesOptions = {}
) => {
  const { services } = useKibana();

  return useQuery({
    queryKey: queryKeys.tracing.projectTraces(projectName, filters),
    queryFn: async (): Promise<GetProjectTracesResponse> => {
      const url = EVALS_TRACING_PROJECT_TRACES_URL.replace(
        '{projectName}',
        encodeURIComponent(projectName)
      );
      const query: Record<string, string | number> = {};
      if (filters.from) query.from = filters.from;
      if (filters.to) query.to = filters.to;
      if (filters.name) query.name = filters.name;
      if (filters.sortField) query.sort_field = filters.sortField;
      if (filters.sortOrder) query.sort_order = filters.sortOrder;
      if (filters.page) query.page = filters.page;
      if (filters.perPage) query.per_page = filters.perPage;

      return services.http!.get<GetProjectTracesResponse>(url, {
        query,
        version: API_VERSIONS.internal.v1,
      });
    },
    enabled: projectName.length > 0,
    keepPreviousData: true,
    refetchInterval: options.refetchInterval,
  });
};
