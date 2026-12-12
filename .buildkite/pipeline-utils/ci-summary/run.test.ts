/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import nock from 'nock';
import { BuildkiteClient } from '../buildkite/client.ts';
import { runBuildSummary } from './run.ts';

const BASE_URL = 'https://api.buildkite.com';
const PIPELINE = 'kibana-pull-request';
const BUILD_PATH = `/v2/organizations/elastic/pipelines/${PIPELINE}/builds/7`;
const OUT_DIR = 'target/ci-summary-test';
const SCHEMA_PATH = join(__dirname, 'schema.json');
const NOW = new Date('2026-01-01T01:00:00.000Z');
const ESC = '\u001b';
const ENV = {
  BUILDKITE_PIPELINE_SLUG: PIPELINE,
  BUILDKITE_BUILD_NUMBER: '7',
  BUILDKITE_JOB_ID: 'post-build',
};

const typesLog = [
  '~~~ Running commands',
  '--- Bootstrap',
  'ok',
  `--- Check Types`,
  `${ESC}[31msrc/a.ts(1,2): error TS2322: nope${ESC}[0m`,
  '🚨 Error: The command exited with status 2',
  '~~~ Running global post-command hook',
].join('\n');

const build = {
  id: 'build-uuid',
  number: 7,
  state: 'running',
  web_url: `https://buildkite.com/elastic/${PIPELINE}/builds/7`,
  branch: 'main',
  commit: 'abc',
  started_at: '2026-01-01T00:00:00.000Z',
  finished_at: null,
  pipeline: { slug: PIPELINE },
  pull_request: { id: '4242', base: 'main', repository: 'elastic/kibana' },
  jobs: [
    {
      id: 'ok',
      type: 'script',
      name: 'Lint',
      step_key: 'lint',
      state: 'passed',
      exit_status: 0,
      web_url: 'https://bk/#ok',
      retried: false,
      retries_count: 0,
      soft_failed: false,
    },
    {
      id: 'types',
      type: 'script',
      name: 'Check Types',
      step_key: 'check_types',
      state: 'failed',
      exit_status: 2,
      web_url: 'https://bk/#types',
      retried: false,
      retries_count: 0,
      soft_failed: false,
    },
    {
      id: 'ftr',
      type: 'script',
      name: 'FTR',
      step_key: 'ftr',
      state: 'failed',
      exit_status: 1,
      web_url: 'https://bk/#ftr',
      retried: false,
      retries_count: 0,
      soft_failed: false,
    },
  ],
};

interface RunCall {
  file: string;
  args: string[];
  timeoutMs: number;
}

describe('runBuildSummary', () => {
  let client: BuildkiteClient;
  let calls: RunCall[];

  beforeAll(() => nock.disableNetConnect());
  afterAll(() => nock.enableNetConnect());

  beforeEach(() => {
    calls = [];
    client = new BuildkiteClient({ baseUrl: BASE_URL, token: 'token' });
    rmSync(OUT_DIR, { recursive: true, force: true });

    nock(BASE_URL).get(BUILD_PATH).query({ include_retried_jobs: 'true' }).reply(200, build);
    nock(BASE_URL).get(`${BUILD_PATH}/jobs/types/log`).reply(200, typesLog);
    nock(BASE_URL).get(`${BUILD_PATH}/jobs/ftr/log`).reply(200, '--- FTR\nfailed test');
  });

  afterEach(() => {
    nock.cleanAll();
    rmSync(OUT_DIR, { recursive: true, force: true });
  });

  const artifactsReply = (extra: object[] = []) => [
    {
      id: 'tf-1',
      job_id: 'ftr',
      path: 'target/test_failures/ftr_abc.json',
      filename: 'ftr_abc.json',
    },
    ...extra,
  ];

  const logArtifacts = () => [
    {
      id: 'log-types',
      job_id: 'post-build',
      path: `${OUT_DIR}/logs/types.txt`,
      filename: 'types.txt',
    },
    { id: 'log-ftr', job_id: 'post-build', path: `${OUT_DIR}/logs/ftr.txt`, filename: 'ftr.txt' },
    // Another artifact of the Post-Build job outside the logs directory must not be picked up.
    { id: 'summary', job_id: 'post-build', path: `${OUT_DIR}/types.txt`, filename: 'types.txt' },
  ];
  const JOB_ARTIFACTS_PATH = `${BUILD_PATH}/jobs/post-build/artifacts`;

  const run = (file: string, args: string[], timeoutMs: number) => {
    calls.push({ file, args, timeoutMs });
    if (file.endsWith('download_artifact.sh')) {
      const dir = args[args.length - 1];
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, 'ftr_abc.json'),
        JSON.stringify({
          jobId: 'ftr',
          name: 'a test',
          githubIssue: 'https://github.com/elastic/kibana/issues/9',
        })
      );
    }
  };

  it('produces the manifest, uploads log tails and publishes to the deterministic URLs', async () => {
    nock(BASE_URL)
      .get(`${BUILD_PATH}/artifacts`)
      .query({ per_page: 100 })
      .reply(200, artifactsReply())
      .get(JOB_ARTIFACTS_PATH)
      .query({ per_page: 100 })
      .reply(200, artifactsReply(logArtifacts()));

    const { manifest, url } = await runBuildSummary({
      client,
      run,
      env: ENV,
      now: () => NOW,
      schemaPath: SCHEMA_PATH,
      outDir: OUT_DIR,
      log: () => {},
    });

    expect(url).toBe('https://ci-artifacts.kibana.dev/ci-summary/build/build-uuid.json');
    expect(manifest.complete).toBe(true);
    expect(manifest.build).toMatchObject({ state: 'failed', prNumber: 4242 });

    const byId = Object.fromEntries(manifest.jobs.map((j) => [j.id, j]));
    expect(byId.types).toMatchObject({
      failureKind: 'command_failed',
      failingSection: '--- Check Types',
      logTailUrl: `https://buildkite.com/organizations/elastic/pipelines/${PIPELINE}/builds/7/jobs/post-build/artifacts/log-types`,
    });
    expect(byId.ftr).toMatchObject({
      failureKind: 'test_failures',
      testFailures: { count: 1, githubIssues: ['https://github.com/elastic/kibana/issues/9'] },
      logTailUrl: expect.stringContaining('/artifacts/log-ftr'),
    });

    expect(readFileSync(join(OUT_DIR, 'logs/types.txt'), 'utf8')).toBe(
      '--- Check Types\nsrc/a.ts(1,2): error TS2322: nope\n'
    );
    expect(JSON.parse(readFileSync(join(OUT_DIR, 'summary.json'), 'utf8'))).toEqual(manifest);

    expect(calls.every((c) => c.timeoutMs > 0)).toBe(true);
    // Activation retries quota errors with up to ~90 s of backoff; a shorter timeout fails falsely.
    expect(
      calls.find((c) => c.file.endsWith('activate_service_account.sh'))?.timeoutMs
    ).toBeGreaterThan(90 * 1000);
    // kibana-pull-request writes the PR pointer but never the shared schema.
    expect(calls.map(({ file, args }) => ({ file, args }))).toEqual([
      {
        file: '.buildkite/scripts/common/download_artifact.sh',
        args: ['--include-retried-jobs', 'target/test_failures/*.json', `${OUT_DIR}/test_failures`],
      },
      { file: 'buildkite-agent', args: ['artifact', 'upload', `${OUT_DIR}/logs/*.txt`] },
      {
        file: '.buildkite/scripts/common/activate_service_account.sh',
        args: ['gs://ci-artifacts.kibana.dev'],
      },
      {
        file: 'gcloud',
        args: [
          'storage',
          'cp',
          '--no-user-output-enabled',
          `${OUT_DIR}/summary.json`,
          'gs://ci-artifacts.kibana.dev/ci-summary/build/build-uuid.json',
        ],
      },
      {
        file: 'gcloud',
        args: [
          'storage',
          'cp',
          '--cache-control=no-cache, max-age=0, no-transform',
          '--no-user-output-enabled',
          `${OUT_DIR}/summary.json`,
          'gs://ci-artifacts.kibana.dev/ci-summary/pr/4242/latest.json',
        ],
      },
      {
        file: '.buildkite/scripts/common/activate_service_account.sh',
        args: ['--unset-impersonation'],
      },
      {
        file: 'buildkite-agent',
        args: [
          'meta-data',
          'set',
          'pr_comment:ci_summary:head',
          '* [CI Summary](https://ci-artifacts.kibana.dev/ci-summary/pr/4242/latest.json)',
        ],
      },
    ]);
  });

  it('marks the manifest incomplete when test failure artifacts exist but cannot be downloaded', async () => {
    nock(BASE_URL)
      .get(`${BUILD_PATH}/artifacts`)
      .query({ per_page: 100 })
      .reply(200, artifactsReply())
      .get(JOB_ARTIFACTS_PATH)
      .query({ per_page: 100 })
      .reply(200, artifactsReply(logArtifacts()));

    const { manifest } = await runBuildSummary({
      client,
      run: (file, args, timeoutMs) => {
        calls.push({ file, args, timeoutMs });
        if (file.endsWith('download_artifact.sh')) {
          throw new Error('timeout: command not found');
        }
      },
      env: ENV,
      now: () => NOW,
      schemaPath: SCHEMA_PATH,
      outDir: OUT_DIR,
      log: () => {},
    });

    expect(manifest.complete).toBe(false);
    expect(manifest.jobs.find((j) => j.id === 'ftr')).toMatchObject({
      failureKind: 'command_failed',
      logTailUrl: expect.stringContaining('/artifacts/log-ftr'),
    });
  });

  it('skips the download entirely when no test failure artifacts exist and still completes', async () => {
    nock(BASE_URL)
      .get(`${BUILD_PATH}/artifacts`)
      .query({ per_page: 100 })
      .reply(200, [])
      .get(JOB_ARTIFACTS_PATH)
      .query({ per_page: 100 })
      .reply(200, logArtifacts());

    const { manifest } = await runBuildSummary({
      client,
      run,
      env: ENV,
      now: () => NOW,
      schemaPath: SCHEMA_PATH,
      outDir: OUT_DIR,
      log: () => {},
    });

    expect(calls.some((c) => c.file.endsWith('download_artifact.sh'))).toBe(false);
    expect(existsSync(join(OUT_DIR, 'test_failures'))).toBe(false);
    expect(manifest.complete).toBe(true);
  });

  it('keeps going when one log fetch fails and flags the manifest incomplete', async () => {
    nock.cleanAll();
    nock(BASE_URL).get(BUILD_PATH).query({ include_retried_jobs: 'true' }).reply(200, build);
    nock(BASE_URL).get(`${BUILD_PATH}/jobs/types/log`).reply(500);
    nock(BASE_URL).get(`${BUILD_PATH}/jobs/ftr/log`).reply(200, '--- FTR\nfailed test');
    nock(BASE_URL)
      .get(`${BUILD_PATH}/artifacts`)
      .query({ per_page: 100 })
      .reply(200, [])
      .get(JOB_ARTIFACTS_PATH)
      .query({ per_page: 100 })
      .reply(200, logArtifacts());

    const { manifest } = await runBuildSummary({
      client,
      run,
      env: ENV,
      now: () => NOW,
      schemaPath: SCHEMA_PATH,
      outDir: OUT_DIR,
      log: () => {},
    });

    expect(manifest.complete).toBe(false);
    const byId = Object.fromEntries(manifest.jobs.map((j) => [j.id, j]));
    expect(byId.types.logTailUrl).toBeUndefined();
    expect(byId.types.failingSection).toBeNull();
    expect(byId.ftr).toMatchObject({ failingSection: '--- FTR', logTailUrl: expect.any(String) });
  });

  it('still publishes, without log tail URLs, when the log tail artifacts cannot be located', async () => {
    nock(BASE_URL)
      .get(`${BUILD_PATH}/artifacts`)
      .query({ per_page: 100 })
      .reply(200, [])
      .get(JOB_ARTIFACTS_PATH)
      .query({ per_page: 100 })
      .reply(500);

    const { manifest } = await runBuildSummary({
      client,
      run,
      env: ENV,
      now: () => NOW,
      schemaPath: SCHEMA_PATH,
      outDir: OUT_DIR,
      log: () => {},
    });

    expect(manifest.complete).toBe(false);
    const byId = Object.fromEntries(manifest.jobs.map((j) => [j.id, j]));
    expect(byId.types).toMatchObject({ failingSection: '--- Check Types' });
    expect(byId.types.logTailUrl).toBeUndefined();
    expect(calls.map((c) => c.args[c.args.length - 1])).toContain(
      'gs://ci-artifacts.kibana.dev/ci-summary/build/build-uuid.json'
    );
  });

  it('still publishes, without test failures, when the build artifacts cannot be listed', async () => {
    nock(BASE_URL)
      .get(`${BUILD_PATH}/artifacts`)
      .query({ per_page: 100 })
      .reply(500)
      .get(JOB_ARTIFACTS_PATH)
      .query({ per_page: 100 })
      .reply(200, logArtifacts());

    const { manifest } = await runBuildSummary({
      client,
      run,
      env: ENV,
      now: () => NOW,
      schemaPath: SCHEMA_PATH,
      outDir: OUT_DIR,
      log: () => {},
    });

    expect(manifest.complete).toBe(false);
    expect(manifest.jobs.find((j) => j.id === 'ftr')?.testFailures).toBeUndefined();
    expect(calls.map((c) => c.file)).not.toContain(
      '.buildkite/scripts/common/download_artifact.sh'
    );
    expect(calls.map((c) => c.args[c.args.length - 1])).toContain(
      'gs://ci-artifacts.kibana.dev/ci-summary/build/build-uuid.json'
    );
  });

  it.each([
    [
      'kibana-on-merge builds of main publish the schema',
      'kibana-on-merge',
      { branch: 'main', pull_request: null },
      ['build/build-uuid.json', 'schema/v1.json'],
    ],
    [
      'release-branch builds leave the schema alone',
      'kibana-on-merge',
      { branch: '9.4', pull_request: null },
      ['build/build-uuid.json'],
    ],
    [
      'child PR pipelines leave the PR pointer alone',
      'kibana-evals-pr-llm-evals',
      {},
      ['build/build-uuid.json'],
    ],
  ])('%s', async (_title, pipeline, overrides, destinations) => {
    nock.cleanAll();
    const path = `/v2/organizations/elastic/pipelines/${pipeline}/builds/7`;
    nock(BASE_URL)
      .get(path)
      .query({ include_retried_jobs: 'true' })
      .reply(200, { ...build, ...overrides, pipeline: { slug: pipeline }, jobs: [build.jobs[0]] });
    nock(BASE_URL).get(`${path}/artifacts`).query({ per_page: 100 }).reply(200, []);

    await runBuildSummary({
      client,
      run,
      env: { ...ENV, BUILDKITE_PIPELINE_SLUG: pipeline },
      now: () => NOW,
      schemaPath: SCHEMA_PATH,
      outDir: OUT_DIR,
      log: () => {},
    });

    expect(
      calls
        .filter((c) => c.file === 'gcloud')
        .map((c) =>
          c.args[c.args.length - 1].replace('gs://ci-artifacts.kibana.dev/ci-summary/', '')
        )
    ).toEqual(destinations);
    expect(calls.some((c) => c.args.includes('meta-data'))).toBe(false);
  });

  it('stops collecting once the budget is spent and still publishes an incomplete manifest', async () => {
    nock(BASE_URL)
      .get(`${BUILD_PATH}/artifacts`)
      .query({ per_page: 100 })
      .reply(200, artifactsReply());
    let clock = NOW.getTime();

    const { manifest } = await runBuildSummary({
      client,
      run,
      env: ENV,
      // Every read after the first lands well past the collection budget.
      now: () => {
        const current = new Date(clock);
        clock += 10 * 60 * 1000;
        return current;
      },
      schemaPath: SCHEMA_PATH,
      outDir: OUT_DIR,
      log: () => {},
    });

    expect(manifest.complete).toBe(false);
    expect(manifest.jobs.every((j) => j.logTailUrl === undefined)).toBe(true);
    expect(calls.map((c) => c.file)).not.toContain(
      '.buildkite/scripts/common/download_artifact.sh'
    );
    expect(calls.some((c) => c.args.includes('upload'))).toBe(false);
    expect(calls.map((c) => c.args[c.args.length - 1])).toContain(
      'gs://ci-artifacts.kibana.dev/ci-summary/build/build-uuid.json'
    );
  });
});
