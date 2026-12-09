/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers, kibanaResponseFactory } from '@kbn/core/server';
import { coreMock, httpServerMock, httpServiceMock } from '@kbn/core/server/mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { MockedVersionedRouter } from '@kbn/core-http-router-server-mocks';
import { API_VERSIONS } from '@kbn/evals-common';
import {
  EVALS_CI_RUNS_TOKEN_URL,
  EVALS_CI_RUNS_URL,
  EVALS_CI_RUN_CANCEL_URL,
  EVALS_CI_RUN_URL,
} from '../../../common/ci_runs/ci_runs';
import { BuildkiteApiError, type BuildkiteBuild } from '../../ci_runs/buildkite_client';
import { getDecryptedCiToken, saveCiToken } from '../../ci_runs/token_store';
import type { RouteDependencies } from '../register_routes';
import { registerCiRunsRoutes, type CiRunsUser } from './register_routes';

jest.mock('../../ci_runs/token_store', () => ({
  getCiTokenStatus: jest.fn().mockResolvedValue({ configured: false }),
  saveCiToken: jest.fn().mockResolvedValue({ configured: true, updatedAt: '2026-12-09T00:00:00Z' }),
  deleteCiToken: jest.fn().mockResolvedValue(undefined),
  getDecryptedCiToken: jest.fn().mockResolvedValue('bkua_token'),
}));

const getDecryptedCiTokenMock = getDecryptedCiToken as jest.Mock;
const saveCiTokenMock = saveCiToken as jest.Mock;

const build: BuildkiteBuild = {
  id: '0190c1a2-1b2c-4d3e-8f90-123456789abc',
  number: 900,
  web_url: 'https://buildkite.com/elastic/kibana-evals-on-demand-llm-evals/builds/900',
  state: 'scheduled',
  branch: 'main',
  message: 'nightshift-investigations on eis/anthropic-claude-5.5-sonnet (Evals UI, jdoe)',
  env: {
    EVAL_SUITE_ID: 'nightshift-investigations',
    EVAL_MODEL_GROUPS: 'eis/anthropic-claude-5.5-sonnet',
  },
  meta_data: { triggered_from: 'evals-ui', triggered_by: 'jdoe' },
};

const defaultUser: CiRunsUser = { username: 'jdoe', profileUid: 'u_jdoe' };

const setup = ({
  user = defaultUser,
  enabled = true,
}: { user?: CiRunsUser | null; enabled?: boolean } = {}) => {
  const router = httpServiceMock.createRouter();
  const logger = loggingSystemMock.createLogger();
  const buildkiteClient = {
    getAccessToken: jest.fn().mockResolvedValue({
      scopes: ['read_builds', 'write_builds', 'read_pipelines'],
      user: { name: 'Jane Doe', email: 'jane@elastic.co' },
    }),
    createBuild: jest.fn().mockResolvedValue(build),
    listBuilds: jest.fn().mockResolvedValue([build]),
    getBuild: jest.fn().mockResolvedValue(build),
    listAnnotations: jest.fn().mockResolvedValue([]),
    cancelBuild: jest.fn().mockResolvedValue({ ...build, state: 'canceling' }),
  };
  const getSuites = jest.fn().mockResolvedValue([
    {
      id: 'nightshift-investigations',
      name: 'Nightshift Investigations',
      tags: [],
      default_model_groups: ['eis/anthropic-claude-5.5-sonnet'],
      weekly_model_groups: [],
      shard_judges: [],
      default_judge: 'eis-openai-gpt-6-sol',
    },
  ]);
  const createBuildkiteClient = jest.fn().mockReturnValue(buildkiteClient);

  registerCiRunsRoutes({
    router,
    logger,
    canEncrypt: true,
    getEncryptedSavedObjectsStart: jest.fn().mockResolvedValue({}),
    ciRuns: {
      isEnabled: jest.fn().mockResolvedValue(enabled),
      suitesRegistry: { getSuites },
      listModels: jest.fn().mockResolvedValue([]),
      getTokenSoClient: jest.fn().mockResolvedValue({}),
      getCurrentUser: jest.fn().mockResolvedValue(user ?? undefined),
      createBuildkiteClient,
    },
  } as unknown as RouteDependencies);

  const versionedRouter = router.versioned as MockedVersionedRouter;
  const context = coreMock.createCustomRequestHandlerContext({});

  const invoke = (
    method: 'get' | 'put' | 'post' | 'delete',
    path: string,
    {
      body,
      params,
      query = {},
    }: {
      body?: Record<string, unknown>;
      params?: Record<string, unknown>;
      query?: Record<string, unknown>;
    } = {}
  ) => {
    const { handler } = versionedRouter.getRoute(method, path).versions[API_VERSIONS.internal.v1];
    return handler(
      context,
      httpServerMock.createKibanaRequest({ method, path, body, params, query }),
      kibanaResponseFactory
    );
  };

  return { invoke, buildkiteClient, createBuildkiteClient, getSuites, logger };
};

const runBody = {
  ref: { type: 'pull_request', number: 123 },
  suite_ids: ['nightshift-investigations'],
  model_groups: ['eis/anthropic-claude-5.5-sonnet'],
};

describe('CI runs routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getDecryptedCiTokenMock.mockResolvedValue('bkua_token');
  });

  describe('feature flag', () => {
    it('returns 404 without calling Buildkite while the flag is off', async () => {
      const { invoke, createBuildkiteClient } = setup({ enabled: false });

      const responses = await Promise.all([
        invoke('get', EVALS_CI_RUNS_TOKEN_URL),
        invoke('put', EVALS_CI_RUNS_TOKEN_URL, { body: { token: 'bkua_x' } }),
        invoke('get', EVALS_CI_RUNS_URL),
        invoke('post', EVALS_CI_RUNS_URL, { body: runBody }),
        invoke('get', EVALS_CI_RUN_URL, { params: { buildNumber: 1 } }),
        invoke('post', EVALS_CI_RUN_CANCEL_URL, { params: { buildNumber: 1 } }),
      ]);

      expect(responses.map(({ status }) => status)).toEqual([404, 404, 404, 404, 404, 404]);
      expect(createBuildkiteClient).not.toHaveBeenCalled();
      expect(getDecryptedCiTokenMock).not.toHaveBeenCalled();
    });
  });

  describe(`POST ${EVALS_CI_RUNS_URL}`, () => {
    it('starts a build with the caller token, env and attribution', async () => {
      const { invoke, buildkiteClient, createBuildkiteClient, getSuites } = setup();

      const response = await invoke('post', EVALS_CI_RUNS_URL, { body: runBody });

      expect(response.status).toBe(200);
      expect(getDecryptedCiTokenMock).toHaveBeenCalledWith(expect.anything(), 'u_jdoe');
      expect(createBuildkiteClient).toHaveBeenCalledWith('bkua_token');
      expect(getSuites).toHaveBeenCalledWith('refs/pull/123/head');
      expect(buildkiteClient.createBuild).toHaveBeenCalledWith({
        branch: 'refs/pull/123/head',
        message: 'nightshift-investigations on eis/anthropic-claude-5.5-sonnet (Evals UI, jdoe)',
        env: {
          EVAL_SUITE_ID: 'nightshift-investigations',
          EVAL_MODEL_GROUPS: 'eis/anthropic-claude-5.5-sonnet',
          EVAL_INCLUDE_EIS_MODELS: '1',
          EVAL_CONNECTOR_ID: 'eis-openai-gpt-6-sol',
          EVAL_TRIGGERED_BY: 'jdoe',
        },
        metaData: { triggered_from: 'evals-ui', triggered_by: 'jdoe' },
      });
      expect(response.payload).toMatchObject({
        number: 900,
        suite_ids: ['nightshift-investigations'],
        triggered_by: 'jdoe',
      });
    });

    it('asks for a token when the caller has none', async () => {
      getDecryptedCiTokenMock.mockResolvedValue(undefined);
      const { invoke, buildkiteClient } = setup();

      const response = await invoke('post', EVALS_CI_RUNS_URL, { body: runBody });

      expect(response.status).toBe(400);
      expect(response.payload).toMatchObject({ attributes: { code: 'BUILDKITE_TOKEN_MISSING' } });
      expect(buildkiteClient.createBuild).not.toHaveBeenCalled();
    });

    it('rejects suites that do not exist at the ref', async () => {
      const { invoke, buildkiteClient } = setup();

      const response = await invoke('post', EVALS_CI_RUNS_URL, {
        body: { ...runBody, suite_ids: ['does-not-exist'] },
      });

      expect(response.status).toBe(400);
      expect(buildkiteClient.createBuild).not.toHaveBeenCalled();
    });

    it('maps a rejected Buildkite token to a 400 instead of a 401', async () => {
      const { invoke, buildkiteClient } = setup();
      buildkiteClient.createBuild.mockRejectedValue(new BuildkiteApiError(401, 'Unauthorized'));

      const response = await invoke('post', EVALS_CI_RUNS_URL, { body: runBody });

      expect(response.status).toBe(400);
      expect(response.payload).toMatchObject({ attributes: { code: 'BUILDKITE_TOKEN_INVALID' } });
    });

    it('requires an authenticated user', async () => {
      const { invoke } = setup({ user: null });

      const response = await invoke('post', EVALS_CI_RUNS_URL, { body: runBody });

      expect(response.status).toBe(400);
    });
  });

  describe(`PUT ${EVALS_CI_RUNS_TOKEN_URL}`, () => {
    it('validates scopes before saving the token', async () => {
      const { invoke, createBuildkiteClient } = setup();

      const response = await invoke('put', EVALS_CI_RUNS_TOKEN_URL, {
        body: { token: 'bkua_new' },
      });

      expect(response.status).toBe(200);
      expect(createBuildkiteClient).toHaveBeenCalledWith('bkua_new');
      expect(saveCiTokenMock).toHaveBeenCalledWith(expect.anything(), 'u_jdoe', 'bkua_new');
    });

    it('surfaces a saved object error instead of a generic 500', async () => {
      saveCiTokenMock.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createBadRequestError('Predefined IDs are not allowed')
      );
      const { invoke } = setup();

      const response = await invoke('put', EVALS_CI_RUNS_TOKEN_URL, {
        body: { token: 'bkua_new' },
      });

      expect(response.status).toBe(400);
      expect(response.payload).toMatchObject({
        message: expect.stringContaining('Predefined IDs are not allowed'),
      });
    });

    it('refuses a token without write_builds', async () => {
      const { invoke, buildkiteClient } = setup();
      buildkiteClient.getAccessToken.mockResolvedValue({ scopes: ['read_builds'] });

      const response = await invoke('put', EVALS_CI_RUNS_TOKEN_URL, {
        body: { token: 'bkua_new' },
      });

      expect(response.status).toBe(400);
      expect(saveCiTokenMock).not.toHaveBeenCalled();
    });
  });

  describe(`GET ${EVALS_CI_RUNS_URL}`, () => {
    const cliBuild: BuildkiteBuild = {
      ...build,
      number: 901,
      meta_data: {},
      creator: { name: 'Jane Doe', email: 'Jane@elastic.co' },
    };
    const otherBuild: BuildkiteBuild = {
      ...build,
      number: 902,
      meta_data: {},
      creator: { name: 'Someone', email: 'someone@elastic.co' },
    };

    it('lists every on-demand build with its source', async () => {
      const { invoke, buildkiteClient } = setup();
      buildkiteClient.listBuilds.mockResolvedValue([build, cliBuild, otherBuild]);

      const response = await invoke('get', EVALS_CI_RUNS_URL, { query: { state: 'running' } });

      expect(buildkiteClient.listBuilds).toHaveBeenCalledWith({
        pipeline: 'on_demand',
        page: 1,
        perPage: 30,
        state: 'running',
      });
      expect(response.payload).toMatchObject({
        page: 1,
        has_more: false,
        runs: [
          { number: 900, source: 'evals-ui' },
          { number: 901, source: 'buildkite' },
          { number: 902, source: 'buildkite' },
        ],
      });
    });

    it("keeps the caller's own builds for scope=mine, from the UI or Buildkite", async () => {
      const { invoke, buildkiteClient } = setup();
      buildkiteClient.listBuilds.mockResolvedValue([build, cliBuild, otherBuild]);

      const response = await invoke('get', EVALS_CI_RUNS_URL, { query: { scope: 'mine' } });

      expect(
        (response.payload as { runs: Array<{ number: number }> }).runs.map(({ number }) => number)
      ).toEqual([900, 901]);
    });
  });

  describe(`GET ${EVALS_CI_RUN_URL}`, () => {
    it('returns any on-demand build with its command steps', async () => {
      const { invoke, buildkiteClient } = setup();
      buildkiteClient.getBuild.mockResolvedValue({
        ...build,
        meta_data: {},
        jobs: [
          { id: 'w', type: 'waiter' },
          {
            id: 'j1',
            type: 'script',
            name: 'LLM Evals: nightshift-investigations (on-demand)',
            state: 'running',
          },
        ],
      });

      const response = await invoke('get', EVALS_CI_RUN_URL, { params: { buildNumber: 900 } });

      expect(response.status).toBe(200);
      expect(response.payload).toMatchObject({
        number: 900,
        source: 'buildkite',
        suites: [{ suite_id: 'nightshift-investigations', state: 'waiting', cells: [] }],
        other_jobs: [
          { id: 'j1', label: 'LLM Evals: nightshift-investigations (on-demand)', state: 'running' },
        ],
      });
    });
  });

  describe(`POST ${EVALS_CI_RUN_CANCEL_URL}`, () => {
    it('cancels the build with the caller token', async () => {
      const { invoke, buildkiteClient } = setup();

      const response = await invoke('post', EVALS_CI_RUN_CANCEL_URL, {
        params: { buildNumber: 900 },
      });

      expect(buildkiteClient.cancelBuild).toHaveBeenCalledWith(900);
      expect(response.payload).toMatchObject({ number: 900, state: 'canceling' });
    });
  });
});
