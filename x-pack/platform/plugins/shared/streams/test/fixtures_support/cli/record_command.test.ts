/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { join } from 'path';
import { CA_CERT_PATH } from '@kbn/dev-utils';
import type { DistributorRecording } from '../distributor/recording';
import { alignWindow, resolveRecordOptions, runRecord, unitFromRecording } from './record_command';
import type { RecordDeps } from './record_command';

const putExchange = (unitYaml: string) => ({
  method: 'PUT',
  pathTemplate: '/v1/units/{id}',
  requestKey: 'key',
  request: { unit_yaml: unitYaml },
  status: 200,
  headers: {},
  body: '{}',
});

const published: DistributorRecording = {
  version: 1,
  exchanges: [putExchange('sources:\n  - id: first\n'), putExchange('sources:\n  - id: last\n')],
};

describe('alignWindow', () => {
  it.each([
    { startMs: Date.parse('2026-12-18T15:20:03Z'), endMs: Date.parse('2026-12-18T15:25:58Z') },
    { startMs: Date.parse('2026-12-18T15:20:10Z'), endMs: Date.parse('2026-12-18T15:26:00Z') },
  ])('rounds the start up and the end down to 10 seconds', ({ startMs, endMs }) => {
    const { start, end } = alignWindow({ startMs, endMs });

    expect([Date.parse(start) % 10_000, Date.parse(end) % 10_000]).toStrictEqual([0, 0]);
    expect(Date.parse(start)).toBeGreaterThanOrEqual(startMs);
    expect(Date.parse(end)).toBeLessThanOrEqual(endMs);
  });
});

describe('resolveRecordOptions', () => {
  it('fills the local stack defaults', () => {
    expect(resolveRecordOptions({ name: 'steady_traffic', run: 'true' })).toMatchObject({
      unitId: 'default',
      proxyUrl: 'http://localhost:18444',
      kibanaUrl: 'http://localhost:5601',
      esUrl: 'https://localhost:9200',
      username: 'elastic_serverless',
      password: 'changeme',
      flushSeconds: 45,
      force: false,
    });
  });

  it('trusts the Kibana dev CA unless --es-ca names another', () => {
    expect(resolveRecordOptions({ name: 'a', run: 'true' }).esCa).toBe(CA_CERT_PATH);
    expect(resolveRecordOptions({ name: 'a', run: 'true', esCa: '/tmp/ca.pem' }).esCa).toBe(
      '/tmp/ca.pem'
    );
  });

  it('keeps a colon inside the password', () => {
    expect(
      resolveRecordOptions({ name: 'a', run: 'true', auth: 'elastic:pass:word' })
    ).toMatchObject({ username: 'elastic', password: 'pass:word' });
  });

  it.each([
    { flags: { name: 'Bad Name', run: 'true' }, message: 'lowercase' },
    { flags: { name: 'ok' }, message: '--run' },
    { flags: { name: 'ok', run: '  ' }, message: '--run' },
  ])('rejects $flags', ({ flags, message }) => {
    expect(() => resolveRecordOptions(flags)).toThrow(message);
  });
});

describe('unitFromRecording', () => {
  it('reads the last published unit_yaml', () => {
    expect(unitFromRecording(published)).toStrictEqual({ sources: [{ id: 'last' }] });
  });

  it('fails when the proxy saw no unit save', () => {
    expect(() => unitFromRecording({ version: 1, exchanges: [] })).toThrow('no unit save');
  });
});

describe('runRecord', () => {
  const options = resolveRecordOptions({ name: 'demo', run: 'publish && traffic' });
  const directory = options.directory;

  const createDeps = (overrides: Partial<RecordDeps> = {}) => {
    const written: Record<string, unknown> = {};
    const calls: string[] = [];
    const statsRequests: Array<Parameters<RecordDeps['fetchStats']>[0]> = [];
    let clock = Date.parse('2026-12-18T15:20:03Z');
    const deps: RecordDeps = {
      now: () => {
        clock += 300_000;
        return clock;
      },
      sleep: async (milliseconds) => {
        calls.push(`sleep ${milliseconds}`);
      },
      runShell: async (command) => {
        calls.push(`run ${command}`);
        return 0;
      },
      startCapture: async (unitId) => {
        calls.push(`start ${unitId}`);
      },
      stopCapture: async () => {
        calls.push('stop');
        return published;
      },
      saveMetrics: async () => {
        calls.push('save');
        return { count: 12 };
      },
      fetchStats: async (request) => {
        statsRequests.push(request);
        return { components: request.components ? { withIncludes: true } : { plain: true } };
      },
      exists: () => false,
      writeJson: (path, value) => {
        written[path] = value;
      },
      log: () => undefined,
      ...overrides,
    };
    return { deps, written, calls, statsRequests };
  };

  it('captures around the run command and writes every file of a recording', async () => {
    const { deps, written, calls, statsRequests } = createDeps();

    await runRecord({ options, deps });

    expect(calls).toStrictEqual([
      'start default',
      'run publish && traffic',
      'sleep 45000',
      'stop',
      'save',
    ]);
    expect(Object.keys(written).sort()).toStrictEqual(
      [
        'distributor.json',
        'expected_stats.json',
        'expected_stats_with_includes.json',
        'manifest.json',
        'unit.json',
      ].map((file) => join(directory, file))
    );
    expect(written[join(directory, 'expected_stats.json')]).toStrictEqual({
      components: { plain: true },
    });
    expect(written[join(directory, 'expected_stats_with_includes.json')]).toStrictEqual({
      components: { withIncludes: true },
    });
    expect(statsRequests).toStrictEqual([
      { window: expect.any(Object) },
      {
        window: expect.any(Object),
        components: [{ kind: 'source', id: 'last', include: { requests_series: true } }],
      },
    ]);
  });

  it('writes the description that the user gave into the manifest', async () => {
    const { deps, written } = createDeps();
    const described = resolveRecordOptions({
      name: 'demo',
      run: 'publish && traffic',
      description: 'Every destination rejects events with authentication errors.',
    });

    await runRecord({ options: described, deps });

    expect(written[join(directory, 'manifest.json')]).toMatchObject({
      description: 'Every destination rejects events with authentication errors.',
    });
  });

  it('refuses to replace a recording without force', async () => {
    const { deps, written, calls } = createDeps({ exists: () => true });

    await expect(runRecord({ options, deps })).rejects.toThrow('--force');
    expect([calls, written]).toStrictEqual([[], {}]);
  });

  it('writes nothing when the run command fails', async () => {
    const { deps, written } = createDeps({ runShell: async () => 2 });

    await expect(runRecord({ options, deps })).rejects.toThrow('exited with 2');
    expect(written).toStrictEqual({});
  });

  it('writes nothing when no metrics were captured', async () => {
    const { deps, written } = createDeps({ saveMetrics: async () => ({ count: 0 }) });

    await expect(runRecord({ options, deps })).rejects.toThrow('No metrics');
    expect(written).toStrictEqual({});
  });
});
