/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolingLog } from '@kbn/tooling-log';
import { getSourceEndpoint } from './endpoint';
import type { TrafficTarget } from './exports';
import { UNKNOWN_API_KEY } from './fault_injection';
import type { IngestResponse } from './http_sender';
import { postToIngest } from './http_sender';
import type { OtlpLogsRequest } from './otlp/logs';
import { ECOMMERCE_SCENARIO } from './scenarios/ecommerce';
import type { TrafficSource } from './sources';
import { runTraffic } from './traffic_runner';
import type { TrafficOptions } from './traffic_runner';
import { TrafficStats } from './traffic_stats';

jest.mock('./http_sender', () => ({
  ...jest.requireActual('./http_sender'),
  postToIngest: jest.fn(),
}));

const sendMock = jest.mocked(postToIngest);

const INGEST = 'http://ingest';
const OTLP_OK: IngestResponse = { status: 200, body: '{"partialSuccess":{}}' };

const createTarget = (
  source: TrafficSource,
  overrides: Partial<TrafficTarget> = {}
): TrafficTarget => ({
  source,
  endpoint: getSourceEndpoint(INGEST, source),
  apiKey: `key-${source.id}`,
  ...overrides,
});

const logsTarget = (id: string, overrides: Partial<TrafficTarget> = {}): TrafficTarget =>
  createTarget({ id, type: 'otlp', signals: ['logs'] }, overrides);

const run = async (overrides: Partial<TrafficOptions>): Promise<TrafficStats> => {
  const stats = new TrafficStats();
  await runTraffic({
    targets: [logsTarget('shop-logs')],
    projectId: 'dev',
    scenario: ECOMMERCE_SCENARIO,
    requestsPerInterval: 4,
    intervalMs: 1000,
    errorRate: 0,
    failureStoreRate: 0,
    rejectedRate: 0,
    batchSize: 1000,
    seed: 7,
    once: true,
    stats,
    log: new ToolingLog(),
    ...overrides,
  });
  return stats;
};

const readLogs = (body: string | Uint8Array): OtlpLogsRequest => JSON.parse(String(body));

const servicesOf = ({ resourceLogs }: OtlpLogsRequest): string[] =>
  resourceLogs.map(({ scopeLogs }) => scopeLogs[0].scope.name);

const environmentsOf = ({ resourceLogs }: OtlpLogsRequest): string[] =>
  resourceLogs.flatMap(({ resource }) =>
    resource.attributes
      .filter(({ key }) => key === 'deployment.environment.name')
      .map(({ value }) => ('stringValue' in value ? value.stringValue : ''))
  );

const urlsCalled = (): string[] => sendMock.mock.calls.map(([{ url }]) => url);

describe('runTraffic', () => {
  beforeEach(() => {
    sendMock.mockReset();
    sendMock.mockResolvedValue(OTLP_OK);
  });

  it('sends production and staging logs to the source with its key and the project id', async () => {
    const stats = await run({});

    expect(sendMock).toHaveBeenCalledTimes(1);
    const [request, auth] = sendMock.mock.calls[0];
    expect(request.url).toBe('http://ingest/sources/otlp/shop-logs/v1/logs');
    expect(auth).toMatchObject({ apiKey: 'key-shop-logs', projectId: 'dev' });
    expect(new Set(environmentsOf(readLogs(request.body)))).toEqual(
      new Set(['production', 'staging'])
    );
    expect(stats.acceptedItems).toBeGreaterThan(0);
  });

  it('sends each source type the signals it declares, in its own format', async () => {
    sendMock.mockImplementation(async ({ url }) =>
      url.endsWith('/api/v1/write') ? { status: 204, body: '' } : OTLP_OK
    );

    const stats = await run({
      targets: [
        createTarget({ id: 'shop', type: 'otlp', signals: ['logs', 'metrics', 'traces'] }),
        createTarget({ id: 'prom', type: 'prometheus_remote_write', signals: ['metrics'] }),
        createTarget({ id: 'events', type: 'async_bulk', signals: ['docs'] }),
      ],
      // Enough requests that some are checkouts, which write a business document.
      requestsPerInterval: 40,
    });

    expect(new Set(urlsCalled())).toEqual(
      new Set([
        'http://ingest/sources/otlp/shop/v1/logs',
        'http://ingest/sources/otlp/shop/v1/metrics',
        'http://ingest/sources/otlp/shop/v1/traces',
        'http://ingest/sources/prometheus-remote-write/prom/api/v1/write',
        'http://ingest/sources/elasticsearch/events/_bulk',
      ])
    );
    const contentTypes = new Map(
      sendMock.mock.calls.map(([{ url, headers }]) => [url, headers['content-type']])
    );
    expect(contentTypes.get('http://ingest/sources/otlp/shop/v1/traces')).toBe('application/json');
    expect(contentTypes.get('http://ingest/sources/elasticsearch/events/_bulk')).toBe(
      'application/x-ndjson'
    );
    expect(
      contentTypes.get('http://ingest/sources/prometheus-remote-write/prom/api/v1/write')
    ).toBe('application/x-protobuf');
    expect(stats.format().map((line) => line.split(':')[0])).toEqual(
      expect.arrayContaining([
        'shop log records',
        'shop spans',
        'shop metric data points',
        'prom metric data points',
        'events documents',
      ])
    );
  });

  it('sends only the signals a source was narrowed to', async () => {
    await run({ targets: [createTarget({ id: 'shop', type: 'otlp', signals: ['traces'] })] });

    expect(new Set(urlsCalled())).toEqual(new Set(['http://ingest/sources/otlp/shop/v1/traces']));
  });

  it('splits an interval into requests of at most the batch size', async () => {
    await run({ batchSize: 10 });

    expect(sendMock.mock.calls.length).toBeGreaterThan(1);
    for (const [request] of sendMock.mock.calls) {
      const records = readLogs(request.body).resourceLogs.flatMap(
        ({ scopeLogs }) => scopeLogs[0].logRecords
      );
      expect(records.length).toBeLessThanOrEqual(10);
    }
  });

  it('ships the entry service to the first source and the rest to the second', async () => {
    await run({ targets: [logsTarget('storefront-logs'), logsTarget('backend-logs')] });

    const servicesBySource = new Map<string, Set<string>>();
    for (const [{ url, body }] of sendMock.mock.calls) {
      const services = servicesBySource.get(url) ?? new Set();
      servicesOf(readLogs(body)).forEach((service) => services.add(service));
      servicesBySource.set(url, services);
    }
    expect(servicesBySource.get('http://ingest/sources/otlp/storefront-logs/v1/logs')).toEqual(
      new Set(['storefront'])
    );
    expect(servicesBySource.get('http://ingest/sources/otlp/backend-logs/v1/logs')).not.toContain(
      'storefront'
    );
  });

  it('counts documents the bulk endpoint refused one by one apart from the accepted ones', async () => {
    sendMock.mockImplementation(async ({ body }) => {
      const documents = String(body).trim().split('\n').length / 2;
      const items = Array.from({ length: documents }, (_, index) => ({
        create:
          index === 0
            ? { status: 403, error: { type: 'security_exception', reason: 'not allowed' } }
            : { status: 201 },
      }));
      return { status: 200, body: JSON.stringify({ errors: true, items }) };
    });

    const stats = await run({
      targets: [createTarget({ id: 'events', type: 'async_bulk', signals: ['docs'] })],
      requestsPerInterval: 40,
    });

    expect(stats.format()[0]).toMatch(
      /^events documents: \d+ accepted \(200\), 1 forbidden \(403\) "not allowed"$/
    );
  });

  it('sends the requested share of requests with a key ingest does not know', async () => {
    sendMock.mockImplementation(async (_request, { apiKey }) =>
      apiKey === UNKNOWN_API_KEY ? { status: 401, body: '', error: 'unauthenticated' } : OTLP_OK
    );

    const stats = await run({ rejectedRate: 1 });

    expect(sendMock.mock.calls.every(([, { apiKey }]) => apiKey === UNKNOWN_API_KEY)).toBe(true);
    expect(stats.acceptedItems).toBe(0);
    expect(stats.format()[0]).toContain('unauthenticated (401)');
  });

  it('renews a key that was revoked and resends', async () => {
    sendMock.mockImplementation(async (_request, { apiKey }) =>
      apiKey === 'fresh' ? OTLP_OK : { status: 401, body: '' }
    );
    const renewApiKey = jest.fn(async () => 'fresh');

    const stats = await run({ targets: [logsTarget('shop-logs', { renewApiKey })] });

    expect(renewApiKey).toHaveBeenCalledTimes(1);
    expect(stats.acceptedItems).toBeGreaterThan(0);
  });

  it('renews again when the renewed key is revoked later', async () => {
    const revoked = new Set(['key-shop-logs']);
    let minted = 0;
    sendMock.mockImplementation(async (_request, { apiKey }) => {
      if (revoked.has(apiKey)) {
        return { status: 401, body: '' };
      }
      // Every accepted request is followed by the key being revoked.
      revoked.add(apiKey);
      return OTLP_OK;
    });
    const renewApiKey = jest.fn(async () => `fresh-${++minted}`);

    const stats = await run({ targets: [logsTarget('shop-logs', { renewApiKey })], batchSize: 5 });

    expect(sendMock.mock.calls.length).toBeGreaterThan(4);
    expect(renewApiKey.mock.calls.length).toBeGreaterThan(1);
    expect(stats.format()[0]).not.toContain('401');
  });

  it('stops asking for keys once a fresh one is refused too', async () => {
    sendMock.mockResolvedValue({ status: 401, body: '', error: 'unauthenticated' });
    const renewApiKey = jest.fn(async () => 'fresh');

    const stats = await run({ targets: [logsTarget('shop-logs', { renewApiKey })], batchSize: 10 });

    expect(renewApiKey).toHaveBeenCalledTimes(1);
    expect(stats.acceptedItems).toBe(0);
  });

  it('reconnects when nothing answers, once for all sources, and sends again', async () => {
    let connected = false;
    sendMock.mockImplementation(async () =>
      connected ? OTLP_OK : { status: 0, body: '', error: 'ECONNREFUSED' }
    );
    const reconnect = jest.fn(async () => {
      connected = true;
    });

    const stats = await run({
      targets: [logsTarget('storefront-logs'), logsTarget('backend-logs')],
      reconnect,
    });

    expect(reconnect).toHaveBeenCalledTimes(1);
    expect(stats.format().join()).not.toContain('no response');
    expect(stats.acceptedItems).toBeGreaterThan(0);
  });

  it('stops waiting on a source that stays silent, for the rest of the interval', async () => {
    sendMock.mockResolvedValue({ status: 0, body: '', error: 'timeout' });

    const stats = await run({ batchSize: 10, reconnect: jest.fn(async () => {}) });

    // The first request and one more after reconnecting; the other batches are not sent.
    expect(sendMock).toHaveBeenCalledTimes(2);
    expect(sendMock.mock.calls[1][1]).toMatchObject({ attempts: 1 });
    expect(stats.unansweredItems).toBeGreaterThan(10);
    expect(stats.acceptedItems).toBe(0);
  });

  it('carries on when reconnecting fails', async () => {
    sendMock.mockResolvedValue({ status: 0, body: '', error: 'ECONNREFUSED' });
    const reconnect = jest.fn(async () => {
      throw new Error('the pod is not ready');
    });

    const stats = await run({ reconnect });

    expect(reconnect).toHaveBeenCalled();
    expect(stats.format()[0]).toContain('no response (network) "ECONNREFUSED"');
  });

  it('asks for a key once an interval while Kibana gives none', async () => {
    sendMock.mockResolvedValue({ status: 401, body: '', error: 'unauthenticated' });
    const renewApiKey = jest.fn(async (): Promise<string> => {
      throw new Error('Kibana is unavailable');
    });

    const stats = await run({ targets: [logsTarget('shop-logs', { renewApiKey })], batchSize: 10 });

    expect(sendMock.mock.calls.length).toBeGreaterThan(1);
    expect(renewApiKey).toHaveBeenCalledTimes(1);
    expect(stats.acceptedItems).toBe(0);
  });

  it('asks for a key again in a later interval, and uses it once Kibana answers', async () => {
    sendMock.mockImplementation(async (_request, { apiKey }) =>
      apiKey === 'fresh' ? OTLP_OK : { status: 401, body: '', error: 'unauthenticated' }
    );
    const renewApiKey = jest
      .fn<Promise<string>, []>()
      .mockRejectedValueOnce(new Error('Kibana is unavailable'))
      .mockResolvedValue('fresh');

    const stats = await run({
      targets: [logsTarget('shop-logs', { renewApiKey })],
      once: false,
      durationMs: 120,
      intervalMs: 50,
    });

    expect(renewApiKey).toHaveBeenCalledTimes(2);
    expect(stats.acceptedItems).toBeGreaterThan(0);
  });

  it('ends at its duration rather than after another interval', async () => {
    const startedAt = Date.now();

    await run({ once: false, durationMs: 50, intervalMs: 5000 });

    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(Date.now() - startedAt).toBeLessThan(2000);
  });

  it('keeps sending every interval until its duration', async () => {
    await run({ once: false, durationMs: 120, intervalMs: 50 });

    expect(sendMock.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(sendMock.mock.calls.length).toBeLessThanOrEqual(3);
  });

  it('stops when aborted', async () => {
    const controller = new AbortController();
    sendMock.mockImplementation(async () => {
      controller.abort();
      return OTLP_OK;
    });

    await run({ once: false, signal: controller.signal });

    expect(sendMock).toHaveBeenCalledTimes(1);
  });

  describe('with custom fields', () => {
    const everySource = [
      createTarget({ id: 'shop', type: 'otlp', signals: ['logs', 'metrics', 'traces'] }),
      createTarget({ id: 'events', type: 'async_bulk', signals: ['docs'] }),
    ];
    const bodyOf = (path: string): string =>
      String(sendMock.mock.calls.find(([{ url }]) => url.endsWith(path))?.[0].body);

    it('merges them into every signal of a scenario and counts the cases', async () => {
      const stats = await run({
        targets: everySource,
        requestsPerInterval: 40,
        fields: {
          fields: [
            { name: 'tenant', value: 'acme' },
            { name: 'region', scope: 'resource', value: 'eu' },
          ],
          cases: [{ name: 'audit', weight: 1, set: { 'event.kind': 'audit' } }],
        },
      });

      for (const path of ['/v1/logs', '/v1/traces', '/v1/metrics']) {
        expect(bodyOf(path)).toContain('{"key":"tenant","value":{"stringValue":"acme"}}');
        expect(bodyOf(path)).toContain('{"key":"region","value":{"stringValue":"eu"}}');
      }
      expect(bodyOf('/_bulk')).toContain('"tenant":"acme"');
      expect(bodyOf('/_bulk')).toContain('"event.kind":"audit"');

      const lines = stats.format();
      const accepted = (subject: string): string | undefined =>
        lines.find((line) => line.startsWith(`${subject}:`))?.match(/: (\d+) accepted/)?.[1];
      // Every item is an audit one, so the case counts are the accepted counts.
      expect(lines).toEqual(
        expect.arrayContaining([
          `shop log records by case: audit ${accepted('shop log records')}`,
          `shop spans by case: audit ${accepted('shop spans')}`,
          `events documents by case: audit ${accepted('events documents')}`,
        ])
      );
      expect(lines.some((line) => line.startsWith('shop metric data points by case'))).toBe(false);
    });

    it('leaves records bound for the failure store out of the case counts', async () => {
      const stats = await run({
        failureStoreRate: 1,
        fields: { fields: [], cases: [{ name: 'audit', weight: 1 }] },
      });

      expect(stats.format()).toHaveLength(1);
      expect(stats.format()[0]).toContain('bound for the failure store');
    });

    it('generates only what the fields describe when there is no scenario', async () => {
      const stats = await run({
        targets: everySource,
        scenario: undefined,
        requestsPerInterval: 8,
        fields: {
          service: { name: 'auth' },
          fields: [{ name: 'tenant', value: 'acme' }],
          cases: [],
        },
      });

      expect(servicesOf(readLogs(bodyOf('/v1/logs')))).toEqual(['auth', 'auth']);
      expect(bodyOf('/_bulk')).toContain('{"create":{"_index":"logs-custom.events-default"}}');
      expect(new Set(stats.format())).toEqual(
        new Set([
          'shop log records: 10 accepted (200)',
          'shop spans: 10 accepted (200)',
          'shop metric data points: 6 accepted (200)',
          'events documents: 10 accepted (200)',
        ])
      );
    });

    it('refuses to run with neither a scenario nor fields', async () => {
      await expect(run({ scenario: undefined })).rejects.toThrow(
        'Traffic needs a scenario or a fields file'
      );
    });
  });
});
