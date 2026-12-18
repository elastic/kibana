/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  BuildkiteApiError,
  createBuildkiteClient,
  isOwnBuild,
  toCiRunDetail,
  toCiRunSummary,
  type BuildkiteBuild,
} from './buildkite_client';

const jsonResponse = (status: number, body: unknown) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    statusText: 'status',
    json: async () => body,
    text: async () => JSON.stringify(body),
  }) as unknown as Response;

describe('createBuildkiteClient', () => {
  it('creates a build on the on-demand pipeline with the bearer token', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(201, { number: 1 }));
    const client = createBuildkiteClient({ token: 'bkua_x', fetchImpl });

    await client.createBuild({
      branch: 'main',
      message: 'msg',
      env: { EVAL_SUITE_ID: 'smoke-tests' },
      metaData: { triggered_from: 'evals-ui' },
    });

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      'https://api.buildkite.com/v2/organizations/elastic/pipelines/kibana-evals-on-demand-llm-evals/builds'
    );
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer bkua_x');
    expect(JSON.parse(init.body)).toEqual({
      commit: 'HEAD',
      branch: 'main',
      message: 'msg',
      env: { EVAL_SUITE_ID: 'smoke-tests' },
      meta_data: { triggered_from: 'evals-ui' },
      ignore_pipeline_branch_filters: true,
    });
  });

  it('lists every build of the pipeline with paging and an optional state', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(200, []));
    const client = createBuildkiteClient({ token: 'bkua_x', fetchImpl });

    await client.listBuilds({ page: 2, perPage: 30, state: 'running' });

    const url = new URL(fetchImpl.mock.calls[0][0]);
    expect(url.pathname).toBe(
      '/v2/organizations/elastic/pipelines/kibana-evals-on-demand-llm-evals/builds'
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      page: '2',
      per_page: '30',
      state: 'running',
    });
  });

  it('cancels a build with PUT', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(200, { number: 7 }));
    const client = createBuildkiteClient({ token: 'bkua_x', fetchImpl });

    await client.cancelBuild(7);

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toMatch(/\/builds\/7\/cancel$/);
    expect(init.method).toBe('PUT');
  });

  it('throws a BuildkiteApiError with the API message', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(401, { message: 'No access' }));
    const client = createBuildkiteClient({ token: 'bad', fetchImpl });

    await expect(client.getAccessToken()).rejects.toEqual(new BuildkiteApiError(401, 'No access'));
  });
});

const baseBuild: BuildkiteBuild = {
  id: 'id',
  number: 7,
  web_url: 'https://buildkite.com/x/7',
  state: 'running',
  branch: 'refs/pull/123/head',
  message: 'm',
  started_at: null,
  creator: { name: 'Jane Doe', email: 'jane@elastic.co' },
  env: {
    EVAL_SUITE_ID: 'a, b',
    EVAL_MODEL_GROUPS: 'eis/x',
    EVAL_REPETITIONS: '2',
    EVAL_CONNECTOR_ID: 'eis-judge',
  },
  meta_data: { triggered_by: 'jdoe', triggered_from: 'evals-ui' },
};

describe('toCiRunSummary', () => {
  it('reads suites, models, settings, the PR and attribution from the build', () => {
    expect(toCiRunSummary(baseBuild)).toMatchObject({
      number: 7,
      pull_request: 123,
      started_at: undefined,
      creator: 'Jane Doe',
      triggered_by: 'jdoe',
      source: 'evals-ui',
      suite_ids: ['a', 'b'],
      model_groups: ['eis/x'],
      settings: {
        suite_ids: ['a', 'b'],
        model_groups: ['eis/x'],
        repetitions: 2,
        judge_connector_id: 'eis-judge',
      },
    });
  });

  it('keeps the commit only once Buildkite has resolved it', () => {
    const sha = '0123456789abcdef0123456789abcdef01234567';
    expect(toCiRunSummary({ ...baseBuild, commit: sha }).commit).toBe(sha);
    expect(toCiRunSummary({ ...baseBuild, commit: 'HEAD' }).commit).toBeUndefined();
  });

  it('marks builds started outside the UI as Buildkite builds', () => {
    expect(toCiRunSummary({ ...baseBuild, meta_data: {} }).source).toBe('buildkite');
  });

  it('shows a failed build where some models passed as partially failed', () => {
    const failedJob = { id: '2', type: 'script', name: 'LLM Evals: a / eis-y', state: 'failed' };
    const failedBuild: BuildkiteBuild = {
      ...baseBuild,
      state: 'failed',
      env: { ...baseBuild.env, EVAL_SUITE_ID: 'a' },
      jobs: [{ id: '1', type: 'script', name: 'LLM Evals: a / eis-x', state: 'passed' }, failedJob],
    };
    expect(toCiRunSummary(failedBuild)).toMatchObject({
      state: 'failed',
      outcome_state: 'partially_failed',
    });
    expect(toCiRunSummary({ ...failedBuild, jobs: [failedJob] }).outcome_state).toBe('failed');
    expect(toCiRunSummary({ ...failedBuild, jobs: undefined }).outcome_state).toBe('failed');
  });
});

describe('toCiRunDetail', () => {
  it('keeps only command steps and groups eval steps by suite', () => {
    const detail = toCiRunDetail({
      ...baseBuild,
      jobs: [
        { id: 'w', type: 'waiter' },
        { id: 's', type: 'script', name: 'LLM Evals: a (on-demand)', state: 'passed' },
        { id: 'e', type: 'script', name: 'LLM Evals: a / eis-x', state: 'running' },
      ],
    });

    expect(detail.other_jobs).toEqual([
      { id: 's', label: 'LLM Evals: a (on-demand)', state: 'passed' },
    ]);
    expect(detail.suites[0]).toMatchObject({
      suite_id: 'a',
      state: 'running',
      cells: [{ connector_id: 'eis-x', shards: [{ id: 'e' }] }],
    });
  });
});

describe('isOwnBuild', () => {
  it('matches the Kibana user that started it from the UI', () => {
    expect(isOwnBuild(baseBuild, { kibanaUsername: 'jdoe' })).toBe(true);
  });

  it('matches the Buildkite creator email case-insensitively', () => {
    expect(
      isOwnBuild(
        { ...baseBuild, meta_data: {} },
        { kibanaUsername: 'other', buildkiteEmail: 'Jane@Elastic.co' }
      )
    ).toBe(true);
  });

  it("does not match someone else's build", () => {
    expect(
      isOwnBuild(
        { ...baseBuild, meta_data: {} },
        { kibanaUsername: 'other', buildkiteEmail: 'x@y' }
      )
    ).toBe(false);
  });
});
