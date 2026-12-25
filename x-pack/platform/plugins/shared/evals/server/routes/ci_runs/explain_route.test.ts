/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { kibanaResponseFactory } from '@kbn/core/server';
import { coreMock, httpServerMock, httpServiceMock } from '@kbn/core/server/mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { MockedVersionedRouter } from '@kbn/core-http-router-server-mocks';
import { API_VERSIONS } from '@kbn/evals-common';
import { EVALS_CI_RUN_EXPLAIN_URL } from '../../../common/ci_runs/explain';
import type { BuildkiteBuild } from '../../ci_runs/buildkite_client';
import { createExplanationCache } from '../../ci_runs/explain';
import { findBaseline, getExecutionScores } from '../../ci_runs/run_scores';
import type { RouteDependencies } from '../register_routes';
import { registerCiRunsRoutes } from './register_routes';

jest.mock('../../ci_runs/token_store', () => ({
  getDecryptedCiToken: jest.fn().mockResolvedValue('bkua_token'),
}));

jest.mock('../../ci_runs/run_scores', () => ({
  ...jest.requireActual('../../ci_runs/run_scores'),
  getExecutionScores: jest.fn(),
  findBaseline: jest.fn(),
}));

const getExecutionScoresMock = getExecutionScores as jest.Mock;
const findBaselineMock = findBaseline as jest.Mock;

const build: BuildkiteBuild = {
  id: 'build-uuid',
  number: 900,
  web_url: 'https://buildkite.com/elastic/x/builds/900',
  state: 'failed',
  branch: 'main',
  message: 'Smoke on gpt',
  env: { EVAL_SUITE_ID: 'smoke', EVAL_MODEL_GROUPS: 'eis/gpt' },
  meta_data: {
    'kbn-evals:suite-failure-log:smoke:eis-gpt': 'Error: fetch failed ECONNREFUSED',
    'kbn-evals:execution-id:smoke:eis-gpt': 'bk-build-uuid::smoke::gpt',
  },
  jobs: [{ id: 'step-1', type: 'script', name: 'LLM Evals: smoke / eis-gpt', state: 'failed' }],
};

const explanation = {
  outcome: 'failed',
  headline: 'The Kibana under test was unreachable.',
  summary: 'Every call failed to connect.',
  cause: 'infrastructure',
  evidence: ['fetch failed ECONNREFUSED'],
  next_steps: ['Re-run the build'],
  confidence: 'high',
};

const setup = ({
  enabled = true,
  aiConnector = { id: 'eis-claude', name: 'Claude' },
}: { enabled?: boolean; aiConnector?: { id: string; name: string } | null } = {}) => {
  const router = httpServiceMock.createRouter();
  const generateExplanation = jest.fn().mockResolvedValue(explanation);
  const buildkiteClient = {
    getBuild: jest.fn().mockResolvedValue(build),
    listAnnotations: jest.fn().mockResolvedValue([]),
  };

  registerCiRunsRoutes({
    router,
    logger: loggingSystemMock.createLogger(),
    canEncrypt: true,
    getEncryptedSavedObjectsStart: jest.fn().mockResolvedValue({}),
    getSpaceId: jest.fn().mockResolvedValue('default'),
    ciRuns: {
      isEnabled: jest.fn().mockResolvedValue(enabled),
      suitesRegistry: { getSuites: jest.fn() },
      listModels: jest.fn(),
      getTokenSoClient: jest.fn(),
      getCurrentUser: jest.fn().mockResolvedValue({ username: 'jdoe' }),
      createBuildkiteClient: jest.fn().mockReturnValue(buildkiteClient),
      resolveAiConnector: jest.fn().mockResolvedValue(aiConnector ?? undefined),
      generateExplanation,
      explanationCache: createExplanationCache(),
    },
  } as unknown as RouteDependencies);

  const context = coreMock.createCustomRequestHandlerContext({
    evals: { evaluationScoreService: { search: jest.fn() } },
  });
  const { handler } = (router.versioned as MockedVersionedRouter).getRoute(
    'post',
    EVALS_CI_RUN_EXPLAIN_URL
  ).versions[API_VERSIONS.internal.v1];

  const invoke = (body: Record<string, unknown>) =>
    handler(
      context,
      httpServerMock.createKibanaRequest({
        method: 'post',
        path: EVALS_CI_RUN_EXPLAIN_URL,
        params: { buildNumber: 900 },
        body,
      }),
      kibanaResponseFactory
    );

  return { invoke, generateExplanation };
};

describe(`POST ${EVALS_CI_RUN_EXPLAIN_URL}`, () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getExecutionScoresMock.mockResolvedValue([{ evaluator: 'correctness', mean: 0.5, count: 4 }]);
    findBaselineMock.mockResolvedValue({
      execution_id: 'bk-older::smoke::gpt',
      schedule: 'daily',
      build_number: 77,
    });
  });

  const cellBody = { scope: 'cell', suite_id: 'smoke', connector_id: 'eis-gpt' };

  it('explains a model with its log, rule-based category and scores vs main', async () => {
    const { invoke, generateExplanation } = setup();

    const response = await invoke(cellBody);

    expect(response.status).toBe(200);
    expect(response.payload).toMatchObject({
      explanation,
      ai_connector: { id: 'eis-claude', name: 'Claude' },
      cached: false,
    });
    const { input, connectorId } = generateExplanation.mock.calls[0][0];
    expect(connectorId).toBe('eis-claude');
    expect(input).toContain('Rule-based category: infrastructure');
    expect(input).toContain('Error: fetch failed ECONNREFUSED');
    expect(input).toContain('correctness: 0.500 (n=4) vs main 0.500 (+0.000)');
    expect(input).toContain('compared with the latest daily run on main, build #77');
    expect(findBaselineMock).toHaveBeenCalledWith(expect.anything(), {
      suiteId: 'smoke',
      modelId: 'gpt',
      spaceId: 'default',
      excludeBuildId: 'build-uuid',
    });
  });

  it('serves a repeated request from the cache unless asked to refresh', async () => {
    const { invoke, generateExplanation } = setup();

    await invoke(cellBody);
    const cached = await invoke(cellBody);
    expect(cached.payload).toMatchObject({ cached: true });
    expect(generateExplanation).toHaveBeenCalledTimes(1);

    await invoke({ ...cellBody, refresh: true });
    expect(generateExplanation).toHaveBeenCalledTimes(2);
  });

  it('still explains when scores cannot be loaded', async () => {
    getExecutionScoresMock.mockRejectedValue(new Error('no index'));
    const { invoke, generateExplanation } = setup();

    const response = await invoke(cellBody);

    expect(response.status).toBe(200);
    expect(generateExplanation.mock.calls[0][0].input).toContain(
      'Scores: none found in this Kibana'
    );
  });

  it('asks for an AI connector when none is available', async () => {
    const { invoke, generateExplanation } = setup({ aiConnector: null });

    const response = await invoke(cellBody);

    expect(response.status).toBe(400);
    expect(response.payload).toMatchObject({ attributes: { code: 'AI_CONNECTOR_MISSING' } });
    expect(generateExplanation).not.toHaveBeenCalled();
  });

  it('returns 404 for a model that is not part of the run', async () => {
    const { invoke } = setup();

    const response = await invoke({ ...cellBody, connector_id: 'eis-unknown' });

    expect(response.status).toBe(404);
  });

  it('returns 404 while the feature flag is off', async () => {
    const { invoke, generateExplanation } = setup({ enabled: false });

    expect((await invoke(cellBody)).status).toBe(404);
    expect(generateExplanation).not.toHaveBeenCalled();
  });
});
