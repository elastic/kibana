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
