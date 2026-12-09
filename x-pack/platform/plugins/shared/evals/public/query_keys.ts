/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const queryKeys = {
  evaluators: {
    all: ['evals', 'evaluators'] as const,
    list: () => ['evals', 'evaluators', 'list'] as const,
    detail: (name: string, version?: string) =>
      ['evals', 'evaluators', 'detail', name, version] as const,
  },
  datasets: {
    all: ['evals', 'datasets'] as const,
    lists: ['evals', 'datasets', 'list'] as const,
    list: (filters?: {
      page?: number;
      perPage?: number;
      search?: string;
      tags?: string[];
      maturity?: string[];
      sortField?: string;
      sortOrder?: string;
    }) => ['evals', 'datasets', 'list', filters] as const,
    detail: (datasetId: string) => ['evals', 'datasets', 'detail', datasetId] as const,
    tagSuggestions: () => ['evals', 'datasets', 'tagSuggestions'] as const,
  },
  remotes: {
    all: ['evals', 'remotes'] as const,
    list: () => ['evals', 'remotes', 'list'] as const,
  },
  ciRuns: {
    all: ['evals', 'ciRuns'] as const,
    token: () => ['evals', 'ciRuns', 'token'] as const,
    models: () => ['evals', 'ciRuns', 'models'] as const,
    suites: (ref: string) => ['evals', 'ciRuns', 'suites', ref] as const,
    lists: () => ['evals', 'ciRuns', 'list'] as const,
    list: (filters: {
      pipeline: string;
      scope: string;
      state?: string;
      suiteId?: string;
      page: number;
    }) => ['evals', 'ciRuns', 'list', filters] as const,
    detail: (pipeline: string, buildNumber: number) =>
      ['evals', 'ciRuns', 'detail', pipeline, buildNumber] as const,
    baseline: (suiteId: string, modelId: string) =>
      ['evals', 'ciRuns', 'baseline', suiteId, modelId] as const,
  },
  experiments: {
    all: ['evals', 'experiments'] as const,
    list: (filters?: {
      suiteId?: string;
      modelId?: string;
      branch?: string;
      buildId?: string;
      page?: number;
      perPage?: number;
    }) => ['evals', 'experiments', 'list', filters] as const,
    detail: (experimentId: string, executionId?: string) =>
      ['evals', 'experiments', 'detail', experimentId, executionId] as const,
    scores: (experimentId: string, executionId?: string) =>
      ['evals', 'experiments', 'scores', experimentId, executionId] as const,
    datasetExamples: (
      experimentId: string,
      datasetId: string,
      executionId?: string,
      includePreviews = false
    ) =>
      [
        'evals',
        'experiments',
        'datasets',
        'examples',
        experimentId,
        datasetId,
        executionId,
        includePreviews,
      ] as const,
    exampleDetails: (
      experimentId: string,
      datasetId: string,
      exampleId: string,
      repetitionIndex: number,
      executionId?: string
    ) =>
      [
        'evals',
        'experiments',
        'examples',
        'details',
        experimentId,
        executionId,
        datasetId,
        exampleId,
        repetitionIndex,
      ] as const,
    compare: (type: string, baselineId: string, targetId: string, repetitionPolicy?: string) =>
      ['evals', 'experiments', 'compare', type, baselineId, targetId, repetitionPolicy] as const,
  },
  leaderboard: {
    all: ['evals', 'leaderboard'] as const,
    detail: (filters: object) => ['evals', 'leaderboard', filters] as const,
    examples: (filters: object) => ['evals', 'leaderboard', 'examples', filters] as const,
  },
  examples: {
    all: ['evals', 'examples'] as const,
    scores: (exampleId: string, datasetId?: string) =>
      ['evals', 'examples', 'scores', exampleId, datasetId ?? null] as const,
  },
  traces: {
    all: ['evals', 'traces'] as const,
    detail: (traceId: string) => ['evals', 'traces', 'detail', traceId] as const,
  },
  onlineEvals: {
    all: ['evals', 'online_evals'] as const,
    list: () => ['evals', 'online_evals', 'list'] as const,
    detail: (workflowId: string) => ['evals', 'online_evals', 'detail', workflowId] as const,
    scores: (workflowId: string, page: number, perPage: number) =>
      ['evals', 'online_evals', 'scores', workflowId, page, perPage] as const,
  },
  tracing: {
    all: ['evals', 'tracing'] as const,
    projects: (filters?: {
      from?: string;
      to?: string;
      name?: string;
      page?: number;
      perPage?: number;
    }) => ['evals', 'tracing', 'projects', filters] as const,
    projectTraces: (
      projectName: string,
      filters?: {
        from?: string;
        to?: string;
        name?: string;
        sortField?: string;
        sortOrder?: string;
        page?: number;
        perPage?: number;
      }
    ) => ['evals', 'tracing', 'projects', projectName, 'traces', filters] as const,
  },
};
