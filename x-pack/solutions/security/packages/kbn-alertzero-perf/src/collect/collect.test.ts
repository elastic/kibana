/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolingLog } from '@kbn/tooling-log';
import type { RunManifest } from '../manifest';
import {
  buildRunLabels,
  collectMetrics,
  ensureResultsIndexTemplate,
  resultDocumentId,
  toNdjson,
  toResultDocs,
  writeToResultsStore,
} from './collect';
import { RESULTS_INDEX_TEMPLATE_NAME } from './results_template';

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
      mock_route: null,
      mock_image: null,
      mock_latency_p50_ms: null,
      mock_latency_p95_ms: null,
      mock_seed: null,
      runner_commit: null,
      triggers_per_second: 1,
      workers: ['triage'],
      window_from: window.from,
      window_to: window.to,
    });
  });

  it('labels mock runs with the mock route, image and latencies', () => {
    const mockManifest: RunManifest = {
      ...manifest,
      llm: {
        mode: 'mock',
        mockRoute: 'inference',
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
      mock_route: 'inference',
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

describe('resultDocumentId', () => {
  it('ignores price_catalog_fetched_at like @timestamp', () => {
    const row = { ...labels, metric: 'estimated_cost_summary', estimated_cost_usd: 1.25 };
    const later = {
      ...row,
      '@timestamp': '2026-12-11T17:00:00.000Z',
      price_catalog_fetched_at: '2026-12-11T17:00:00.000Z',
    };
    expect(resultDocumentId(row)).toBe(resultDocumentId(later));
  });

  it('is stable across collect times for the same window and metric row', () => {
    const row = {
      ...labels,
      metric: 'workflow_runs',
      workflowId: 'system-security-floor-alert-analysis',
      runs: 10,
      completed: 9,
      failed: 0,
      skipped: 0,
      cancelled: 1,
      running: 0,
    };
    const later = { ...row, '@timestamp': '2026-12-14T20:14:25.760Z' };
    expect(resultDocumentId(row)).toBe(resultDocumentId(later));
  });

  it('keeps the id when a re-collect finds grown counts', () => {
    const row = { ...labels, metric: 'workflow_runs', workflowId: 'wf-1', runs: 10, running: 2 };
    const later = { ...row, runs: 12, running: 0 };
    expect(resultDocumentId(row)).toBe(resultDocumentId(later));
  });

  it('gives each grouping row its own id', () => {
    const row = { ...labels, metric: 'workflow_runs', workflowId: 'wf-1', runs: 10 };
    expect(resultDocumentId(row)).not.toBe(resultDocumentId({ ...row, workflowId: 'wf-2' }));
    expect(resultDocumentId(row)).not.toBe(resultDocumentId({ ...row, metric: 'proposals' }));
  });

  it('changes when the collection window changes', () => {
    const a = { ...labels, metric: 'alerts_per_hour', alerts: 1, hour: '2026-12-10T16:00:00.000Z' };
    const b = {
      ...a,
      window_to: '2026-12-12T00:00:00.000Z',
    };
    expect(resultDocumentId(a)).not.toBe(resultDocumentId(b));
  });
});

describe('ensureResultsIndexTemplate', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('puts the composable template', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce(new Response('{"acknowledged":true}'));
    await ensureResultsIndexTemplate({
      url: 'https://results.es.example.com',
      apiKey: 'writer',
      log: new ToolingLog(),
    });
    expect(global.fetch).toHaveBeenCalledWith(
      `https://results.es.example.com/_index_template/${RESULTS_INDEX_TEMPLATE_NAME}`,
      expect.objectContaining({ method: 'PUT' })
    );
  });

  it('warns and continues when the writer key cannot manage templates', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce(new Response('forbidden', { status: 403 }));
    await expect(
      ensureResultsIndexTemplate({
        url: 'https://results.es.example.com',
        apiKey: 'writer',
        log: new ToolingLog(),
      })
    ).resolves.toBeUndefined();
  });
});

describe('writeToResultsStore', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('indexes with deterministic ids after ensuring the template', async () => {
    const docs = [
      {
        ...labels,
        metric: 'workflow_runs',
        workflowId: 'wf-1',
        runs: 1,
        completed: 1,
        failed: 0,
        skipped: 0,
      },
    ];
    const id = resultDocumentId(docs[0]);
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(new Response('{"acknowledged":true}'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ errors: false })));

    await writeToResultsStore(
      { url: 'https://results.es.example.com', apiKey: 'writer', index: 'alertzero-perf-results' },
      docs,
      new ToolingLog()
    );

    const bulkCall = (global.fetch as jest.Mock).mock.calls[1];
    expect(bulkCall[0]).toBe('https://results.es.example.com/_bulk');
    expect(bulkCall[1].body).toContain(`"index":{"_index":"alertzero-perf-results","_id":"${id}"}`);
  });
});
