/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import execa from 'execa';
import { parse } from 'yaml';
import { ToolingLog } from '@kbn/tooling-log';
import {
  DEFAULT_GENEVE_CHART,
  assertFinishWithin,
  assertTriggersPerSecond,
  cancelGeneve,
  createGeneveApiKey,
  getGeneveKeyExpiration,
  invalidateGeneveApiKeys,
  parseObcLabels,
  renderGeneveSpec,
} from './geneve';

jest.mock('execa');
const execaMock = execa as unknown as jest.Mock;

const labels = { division: 'engineering', org: 'security', team: 'alertzero', project: 'perf' };

describe('renderGeneveSpec', () => {
  it('renders the obc request with labels and explicit ports', () => {
    const spec = renderGeneveSpec({
      chart: DEFAULT_GENEVE_CHART,
      labels,
      triggersPerSecond: 2,
      esUrl: 'https://az-perf.es.example.com',
      kibanaUrl: 'https://az-perf.kb.example.com:9243/',
      apiKeySecret: 'projects/123/secrets/geneve-key',
      finishWithin: '24h',
    });

    expect(parse(spec)).toEqual({
      chart: DEFAULT_GENEVE_CHART,
      action: 'alerts',
      labels,
      inputs: {
        triggers_per_second: 2,
        target_es_url: 'https://az-perf.es.example.com:443',
        target_kibana_url: 'https://az-perf.kb.example.com:9243',
        target_api_key: 'projects/123/secrets/geneve-key',
      },
      finish_within: '24h',
    });
  });
});

describe('parseObcLabels', () => {
  it('parses all four labels', () => {
    expect(
      parseObcLabels('division=engineering, org=security,team=alertzero,project=perf')
    ).toEqual(labels);
  });

  it('rejects a missing label', () => {
    expect(() => parseObcLabels('division=engineering,org=security,team=alertzero')).toThrow(
      'obc label "project"'
    );
  });

  it('rejects a label obc would refuse', () => {
    expect(() =>
      parseObcLabels('division=Engineering,org=security,team=alertzero,project=perf')
    ).toThrow('obc label "division"');
  });
});

describe('assertFinishWithin', () => {
  it.each(['30s', '45m', '24h', '20d', '1h30m', 'never'])('accepts %s', (value) => {
    expect(() => assertFinishWithin(value)).not.toThrow();
  });

  it.each(['', '24', '1 day', 'forever'])('rejects "%s"', (value) => {
    expect(() => assertFinishWithin(value)).toThrow('finish within');
  });
});

describe('getGeneveKeyExpiration', () => {
  it.each([
    ['45m', '405m'],
    ['24h', '1800m'],
    ['1h30m', '450m'],
    ['2d', '3240m'],
  ])('lets the key outlive a %s load by six hours', (finishWithin, expiration) => {
    expect(getGeneveKeyExpiration(finishWithin)).toBe(expiration);
  });

  it('leaves a key for an endless load to `down`', () => {
    expect(getGeneveKeyExpiration('never')).toBeUndefined();
  });
});

describe('Geneve API key', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });
  const target = { esUrl: 'https://es.example/', auth: { Authorization: 'ApiKey admin' } };

  it('creates the key with the run name and expiration', async () => {
    const fetchMock = jest.fn().mockResolvedValue(new Response('{"encoded":"abc"}'));
    global.fetch = fetchMock;

    await expect(
      createGeneveApiKey({ ...target, runId: 'az-perf-1', expiration: '405m' })
    ).resolves.toBe('abc');

    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      name: 'geneve-az-perf-1',
      metadata: { alertzero_perf_run: 'az-perf-1' },
      expiration: '405m',
    });
  });

  it('invalidates the run keys by name', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValue(new Response('{"invalidated_api_keys":["k1"],"error_count":0}'));
    global.fetch = fetchMock;

    await invalidateGeneveApiKeys({ ...target, runId: 'az-perf-1', log: new ToolingLog() });

    expect(fetchMock).toHaveBeenCalledWith('https://es.example/_security/api_key', {
      method: 'DELETE',
      headers: { Authorization: 'ApiKey admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'geneve-az-perf-1' }),
    });
  });

  it('fails when Elasticsearch reports per-key invalidation errors', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue(
        new Response(
          '{"invalidated_api_keys":[],"error_count":1,"error_details":[{"reason":"boom"}]}'
        )
      );

    await expect(
      invalidateGeneveApiKeys({ ...target, runId: 'az-perf-1', log: new ToolingLog() })
    ).rejects.toThrow('failed for 1 key(s): boom');
  });
});

describe('assertTriggersPerSecond', () => {
  it.each([1, 2, 10])('accepts %s', (value) => {
    expect(() => assertTriggersPerSecond(value)).not.toThrow();
  });

  it.each([0, 0.1, 1.5, -1, Number.NaN])('rejects %s', (value) => {
    expect(() => assertTriggersPerSecond(value)).toThrow('triggers per second');
  });
});

describe('cancelGeneve', () => {
  const log = new ToolingLog();

  beforeEach(() => {
    execaMock.mockReset();
  });

  it('cancels a running execution', async () => {
    execaMock.mockResolvedValueOnce({ stdout: JSON.stringify({ state: 'running' }) });
    execaMock.mockResolvedValueOnce({ stdout: '' });

    await cancelGeneve({ remote: 'obc', executionId: 'exec-1', log });

    expect(execaMock).toHaveBeenLastCalledWith('obc', ['-r', 'obc', 'cancel', 'exec-1', '--yes']);
  });

  it('leaves an execution that reached its deadline alone', async () => {
    execaMock.mockResolvedValueOnce({
      stdout: JSON.stringify({
        state: 'failed',
        finished_at: '2026-12-14T18:53:48Z',
        failure_reason: 'timeout',
      }),
    });

    await cancelGeneve({ remote: 'obc', executionId: 'exec-1', log });

    expect(execaMock).toHaveBeenCalledTimes(1);
    expect(execaMock).toHaveBeenCalledWith('obc', ['-r', 'obc', 'status', 'exec-1', '-o', 'json']);
  });
});
