/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { join } from 'path';
import type { DistributorRecording } from '@kbn/streams-plugin/test/fixtures_support/distributor/recording';
import { alignWindow, resolveRecordOptions, runRecord, unitFromRecording } from './record';
import type { RecordDeps } from './record';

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
    expect(resolveRecordOptions({ name: 'steady_traffic', run: {} })).toMatchObject({
      unitId: 'default',
      flushSeconds: 45,
      force: false,
    });
  });

  it.each(['Bad Name', 'has-dash', ''])('rejects the name %p', (name) => {
    expect(() => resolveRecordOptions({ name, run: {} })).toThrow('lowercase');
  });

  it('keeps the notes in the order they were given', () => {
    expect(
      resolveRecordOptions({ name: 'ok', run: {}, notes: ['first', 'second'] }).notes
    ).toStrictEqual(['first', 'second']);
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
  const runSummary = { template: 'environment_routing', duration_seconds: 150 };
  const options = resolveRecordOptions({ name: 'demo', run: runSummary });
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
      run: async () => {
        calls.push('run');
      },
      getRecording: () => {
        calls.push('get recording');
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

  it('runs, waits for the last metrics, and writes every file of a recording', async () => {
    const { deps, written, calls, statsRequests } = createDeps();

    await runRecord({ options, deps });

    expect(calls).toStrictEqual(['run', 'sleep 45000', 'get recording', 'save']);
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
      run: runSummary,
      description: 'Every destination rejects events with authentication errors.',
      notes: ['fault revoke-destination-keys at 60 s'],
    });

    await runRecord({ options: described, deps });

    expect(written[join(directory, 'manifest.json')]).toMatchObject({
      description: 'Every destination rejects events with authentication errors.',
      run: runSummary,
      notes: ['fault revoke-destination-keys at 60 s'],
    });
  });

  it('leaves the notes out of the manifest when nobody added one', async () => {
    const { deps, written } = createDeps();

    await runRecord({ options, deps });

    expect(written[join(directory, 'manifest.json')]).not.toHaveProperty('notes');
  });

  it('refuses to replace a recording without force', async () => {
    const { deps, written, calls } = createDeps({ exists: () => true });

    await expect(runRecord({ options, deps })).rejects.toThrow('--force');
    expect([calls, written]).toStrictEqual([[], {}]);
  });

  it('writes nothing when the run fails', async () => {
    const { deps, written } = createDeps({
      run: async () => {
        throw new Error('publish failed');
      },
    });

    await expect(runRecord({ options, deps })).rejects.toThrow('publish failed');
    expect(written).toStrictEqual({});
  });

  it('writes nothing when no metrics were captured', async () => {
    const { deps, written } = createDeps({ saveMetrics: async () => ({ count: 0 }) });

    await expect(runRecord({ options, deps })).rejects.toThrow('No metrics');
    expect(written).toStrictEqual({});
  });
});
