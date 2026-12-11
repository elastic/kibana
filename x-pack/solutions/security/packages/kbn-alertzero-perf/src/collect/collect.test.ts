/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolingLog } from '@kbn/tooling-log';
import type { RunManifest } from '../manifest';
import { buildRunLabels, collectMetrics, toNdjson, toResultDocs } from './collect';

const manifest: RunManifest = {
  runId: 'az-perf-20261210-153000',
  createdAt: '2026-12-10T15:30:00.000Z',
  project: {
    kind: 'cloud',
    id: 'abc123',
    name: 'az-perf-20261210-153000',
    region: 'gcp-us-central1',
    kibanaUrl: 'https://az-perf.kb.example.com',
    esUrl: 'https://az-perf.es.example.com',
  },
  llm: { mode: 'eis' },
  load: {
    startedAt: '2026-12-10T16:00:00.000Z',
    triggersPerSecond: 1,
    finishWithin: '24h',
    apiKeySecret: 'projects/123/secrets/geneve-key',
    obcRemote: 'obc',
    executionId: 'exec-1',
  },
  workers: ['triage'],
};

const window = { from: '2026-12-10T16:00:00.000Z', to: '2026-12-11T16:00:00.000Z' };
const labels = buildRunLabels(manifest, window, '2026-12-11T16:05:00.000Z');

describe('buildRunLabels', () => {
  it('labels rows with the run settings', () => {
    expect(labels).toEqual({
      '@timestamp': '2026-12-11T16:05:00.000Z',
      run_id: manifest.runId,
      target_kind: 'cloud',
      project_id: 'abc123',
      region: 'gcp-us-central1',
      kibana_image: null,
      llm_mode: 'eis',
      mock_image: null,
      mock_latency_p50_ms: null,
      mock_latency_p95_ms: null,
      triggers_per_second: 1,
      workers: ['triage'],
      window_from: window.from,
      window_to: window.to,
    });
  });

  it('labels mock runs with the mock image and latencies', () => {
    const mockManifest: RunManifest = {
      ...manifest,
      llm: {
        mode: 'mock',
        mockService: {
          name: 'az-perf-20261210-153000-mock-llm',
          gcpProject: 'sec-eng-prod',
          region: 'us-central1',
          image: 'us-central1-docker.pkg.dev/p/r/mock:1',
          apiKeySecretVersion: 'projects/123/secrets/mock-key/versions/4',
          latencyP50Ms: 2000,
          latencyP95Ms: 8000,
        },
      },
    };
    expect(buildRunLabels(mockManifest, window, '2026-12-11T16:05:00.000Z')).toMatchObject({
      llm_mode: 'mock',
      mock_image: 'us-central1-docker.pkg.dev/p/r/mock:1',
      mock_latency_p50_ms: 2000,
      mock_latency_p95_ms: 8000,
    });
  });
});

describe('toResultDocs', () => {
  it('turns ES|QL columns and values into labelled documents', () => {
    const docs = toResultDocs(labels, 'alerts_per_hour', {
      columns: [
        { name: 'alerts', type: 'long' },
        { name: 'hour', type: 'date' },
      ],
      values: [[42, '2026-12-10T16:00:00.000Z']],
    });
    expect(docs).toEqual([
      { ...labels, metric: 'alerts_per_hour', alerts: 42, hour: '2026-12-10T16:00:00.000Z' },
    ]);
  });
});

describe('collectMetrics', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('records a failing query as an error row and keeps going', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(new Response('reserved for system operations', { status: 400 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ columns: [{ name: 'alerts', type: 'long' }], values: [[7]] }))
      );

    const docs = await collectMetrics({
      esUrl: manifest.project.esUrl,
      auth: { Authorization: 'ApiKey test' },
      queries: [
        { name: 'first', description: '', esql: 'FROM a' },
        { name: 'second', description: '', esql: 'FROM b' },
      ],
      labels,
      log: new ToolingLog(),
    });

    expect(docs).toEqual([
      { ...labels, metric: 'first', error: '400: reserved for system operations' },
      { ...labels, metric: 'second', alerts: 7 },
    ]);
  });
});

describe('collectMetrics with a missing index', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('counts an index that does not exist yet as no rows rather than an error', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: { type: 'verification_exception', reason: 'Unknown index [x]' },
        }),
        { status: 400 }
      )
    );

    const docs = await collectMetrics({
      esUrl: manifest.project.esUrl,
      auth: { Authorization: 'ApiKey test' },
      queries: [{ name: 'first', description: '', esql: 'FROM x' }],
      labels,
      log: new ToolingLog(),
    });

    expect(docs).toEqual([]);
  });
});

describe('toNdjson', () => {
  it('ends every document with a newline', () => {
    expect(toNdjson([{ a: 1 }, { b: 2 }])).toBe('{"a":1}\n{"b":2}\n');
  });
});
