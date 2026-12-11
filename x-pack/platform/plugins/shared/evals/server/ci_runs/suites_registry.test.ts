/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { createSuitesRegistry, parseSuitesFile } from './suites_registry';

const suitesFile = {
  suites: [
    {
      id: 'streams',
      name: 'Streams',
      configPath: 'x-pack/platform/packages/shared/kbn-evals-suite-streams/playwright.config.ts',
      tags: ['platform'],
    },
    {
      id: 'nightshift-investigations',
      name: 'Nightshift Investigations',
      defaultModelGroups: ['eis/anthropic-claude-5.5-sonnet'],
      weeklyEisModelGroups: ['eis/openai-gpt-5.6-sol'],
      defaultJudge: 'eis-abc-1',
      shards: [
        { id: 'customer0-golden', judge: 'eis-openai-gpt-6-sol', specFiles: ['a.spec.ts'] },
        { id: 'unjudged', specFiles: ['b.spec.ts'] },
      ],
    },
  ],
};

const okResponse = (body: unknown) =>
  ({ ok: true, status: 200, json: async () => body }) as unknown as Response;

describe('parseSuitesFile', () => {
  it('projects and sorts suites by name', () => {
    expect(parseSuitesFile(suitesFile)).toEqual([
      {
        id: 'nightshift-investigations',
        name: 'Nightshift Investigations',
        tags: [],
        default_model_groups: ['eis/anthropic-claude-5.5-sonnet'],
        weekly_model_groups: ['eis/openai-gpt-5.6-sol'],
        shard_judges: [{ shard_id: 'customer0-golden', judge: 'eis-openai-gpt-6-sol' }],
        default_judge: 'eis-abc-1',
      },
      {
        id: 'streams',
        name: 'Streams',
        tags: ['platform'],
        default_model_groups: [],
        weekly_model_groups: [],
        shard_judges: [],
      },
    ]);
  });
});

describe('createSuitesRegistry', () => {
  const logger = loggingSystemMock.createLogger();

  it('fetches the file at the requested ref and caches it', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(okResponse(suitesFile));
    const registry = createSuitesRegistry({ logger, isDev: false, fetchImpl });

    await registry.getSuites('refs/pull/123/head');
    const suites = await registry.getSuites('refs/pull/123/head');

    expect(suites).toHaveLength(2);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][0]).toBe(
      'https://raw.githubusercontent.com/elastic/kibana/refs/pull/123/head/.buildkite/pipelines/evals/evals.suites.json'
    );
  });

  it('refetches once the cache expires', async () => {
    let time = 0;
    const fetchImpl = jest.fn().mockResolvedValue(okResponse(suitesFile));
    const registry = createSuitesRegistry({ logger, isDev: false, fetchImpl, now: () => time });

    await registry.getSuites('main');
    time += 11 * 60 * 1000;
    await registry.getSuites('main');

    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('throws outside dev mode when GitHub fails', async () => {
    const fetchImpl = jest.fn().mockResolvedValue({ ok: false, status: 404 } as Response);
    const registry = createSuitesRegistry({ logger, isDev: false, fetchImpl });

    await expect(registry.getSuites('missing-branch')).rejects.toThrow('GitHub returned 404');
  });

  it('falls back to the local checkout in dev mode', async () => {
    const fetchImpl = jest.fn().mockRejectedValue(new Error('offline'));
    const registry = createSuitesRegistry({ logger, isDev: true, fetchImpl });

    const suites = await registry.getSuites('main');

    expect(suites.some(({ id }) => id === 'smoke-tests')).toBe(true);
    expect(logger.warn).toHaveBeenCalled();
  });
});
