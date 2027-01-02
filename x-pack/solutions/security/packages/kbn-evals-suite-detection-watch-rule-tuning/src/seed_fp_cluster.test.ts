/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { seedRuleAndFpAlerts } from '../evals/seed_fp_cluster';
import { ALERTS_INDEX } from './constants';

/**
 * Executes the seeder against a mocked kbn-evals fetch and ES client, so the rule-create
 * call site is pinned by behaviour rather than by a source regex. The kbn-evals fetch
 * defaults to GET: a create call without `method: 'POST'` becomes a read-rule request
 * with no id, returns 400 and fails every case at seed.
 */

interface BulkParams {
  index: string;
  operations: Array<Record<string, unknown>>;
}

const RULES_PATH = '/api/detection_engine/rules';
// Deliberately non-zero: a hard-coded `0` (the fresh-create value) at the baseAlert call
// site must fail these tests.
const CREATED_REVISION = 3;
const CREATED_RULE_ID = 'rule-uuid-from-create-response';

const setup = (createResponse: { id?: string; revision?: number } = {}) => {
  const fetch = jest.fn(async (path: string, options?: Record<string, unknown>) => {
    if (options?.method === 'POST' && path.startsWith(RULES_PATH)) {
      return { id: CREATED_RULE_ID, revision: CREATED_REVISION, ...createResponse };
    }
    if (options?.method === 'DELETE') return {};
    // Mirrors the real API: anything else is a read-rule request with no id.
    throw new Error(`400 Bad Request: unexpected ${String(options?.method ?? 'GET')} ${path}`);
  });
  const bulk = jest.fn(async (_params: BulkParams) => ({ errors: false, items: [] }));
  const log = { info: jest.fn(), warning: jest.fn() };
  const ctx = { fetch, esClient: { bulk }, log } as unknown as Parameters<
    typeof seedRuleAndFpAlerts
  >[0];
  return { ctx, fetch, bulk };
};

const fixture = { id: 'fp-host-exception', ruleType: 'query', expected: 'exception' };

describe('seedRuleAndFpAlerts', () => {
  it('creates the rule with POST to /api/detection_engine/rules', async () => {
    const { ctx, fetch } = setup();
    await seedRuleAndFpAlerts(ctx, fixture, 'unique-1');

    const createCalls = fetch.mock.calls.filter(
      ([path, options]) => path.startsWith(RULES_PATH) && options?.body !== undefined
    );
    expect(createCalls).toHaveLength(1);
    const [path, options] = createCalls[0];
    expect(options?.method).toBe('POST');
    expect(path.split('?')[0]).toBe(RULES_PATH);
    expect(JSON.parse(options?.body as string)).toEqual(
      expect.objectContaining({ type: 'query', enabled: true })
    );
  });

  it('seeds kibana.alert.rule.revision on every alert from the create response', async () => {
    const { ctx, bulk } = setup();
    const { seededUuid } = await seedRuleAndFpAlerts(ctx, fixture, 'unique-2');

    expect(seededUuid).toBe(CREATED_RULE_ID);
    expect(bulk).toHaveBeenCalledTimes(1);
    const [{ index, operations }] = bulk.mock.calls[0];
    expect(index).toBe(ALERTS_INDEX);
    const docs = operations.filter((op) => 'kibana.alert.rule.uuid' in op);
    expect(docs.length).toBeGreaterThan(0);
    for (const doc of docs) {
      expect(doc['kibana.alert.rule.uuid']).toBe(CREATED_RULE_ID);
      expect(doc['kibana.alert.rule.revision']).toBe(CREATED_REVISION);
    }
  });

  it('falls back to revision 0 when the create response omits it', async () => {
    const { ctx, bulk } = setup({ revision: undefined });
    await seedRuleAndFpAlerts(ctx, fixture, 'unique-3');

    const [{ operations }] = bulk.mock.calls[0];
    const docs = operations.filter((op) => 'kibana.alert.rule.uuid' in op);
    expect(docs.length).toBeGreaterThan(0);
    expect(docs.every((d) => d['kibana.alert.rule.revision'] === 0)).toBe(true);
  });
});

describe('seedRuleAndFpAlerts with source events', () => {
  const NOW = Date.parse('2026-01-01T12:00:00.000Z');
  const MINUTE = 60_000;

  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const bulkDocs = ({ operations }: BulkParams) => operations.filter((op) => '@timestamp' in op);

  it('seeds no source events unless asked', async () => {
    const { ctx, bulk } = setup();
    const seeded = await seedRuleAndFpAlerts(ctx, fixture, 'unique-3');

    expect(bulk).toHaveBeenCalledTimes(1);
    expect(seeded).toEqual(
      expect.objectContaining({ alertCount: 5, fpCount: 5, sourceEventIds: [] })
    );
    expect(bulkDocs(bulk.mock.calls[0][0])[0]['@timestamp']).toBe(new Date(NOW).toISOString());
  });

  it('seeds matching events inside the preview window but outside the live rule window', async () => {
    const { ctx, bulk } = setup();
    const { sourceEventIds } = await seedRuleAndFpAlerts(ctx, fixture, 'unique-4', {
      withSourceEvents: true,
    });

    const [alerts, events] = bulk.mock.calls.map(([params]) => params);
    expect(events.index).toBe('logs-endpoint.events.process-default');
    // Data streams only take `create`.
    expect(events.operations.filter((op) => 'create' in op)).toHaveLength(sourceEventIds.length);

    const lastFpAt = Math.max(...bulkDocs(alerts).map((d) => Date.parse(String(d['@timestamp']))));
    // The rule searches the last 10 minutes, so it must not see these events.
    expect(lastFpAt).toBeLessThan(NOW - 30 * MINUTE);
    const docs = bulkDocs(events) as Array<{
      '@timestamp': string;
      host: { name: string; os: { type: string } };
      process: { name: string };
    }>;
    for (const doc of docs) {
      const age = lastFpAt - Date.parse(doc['@timestamp']);
      expect(age).toBeGreaterThan(0);
      expect(age).toBeLessThan(10 * MINUTE);
      expect(doc.process.name).toBe('java');
      expect(doc.host.os.type).toBe('linux');
      expect(doc).not.toHaveProperty(['kibana.alert.reason']);
    }
    const noisy = docs.filter((doc) => doc.host.name === 'build-agent-01');
    expect(noisy).toHaveLength(5);
    expect(docs.length).toBeGreaterThan(noisy.length);
  });

  it('removes exactly the seeded source events when indexing them fails', async () => {
    const { ctx, bulk } = setup();
    const deleteByQuery = jest.fn(async (_params: Record<string, unknown>) => ({}));
    const refresh = jest.fn(async (_params: Record<string, unknown>) => ({}));
    Object.assign(ctx.esClient, { deleteByQuery, indices: { refresh } });
    bulk
      .mockResolvedValueOnce({ errors: false, items: [] })
      .mockResolvedValueOnce({ errors: true, items: [] });

    await expect(
      seedRuleAndFpAlerts(ctx, fixture, 'unique-5', { withSourceEvents: true })
    ).rejects.toThrow('bulk indexing failed');

    const ids = (bulk.mock.calls[1][0].operations as Array<{ create?: { _id: string } }>).flatMap(
      (op) => (op.create ? [op.create._id] : [])
    );
    expect(ids.length).toBeGreaterThan(0);
    expect(refresh).toHaveBeenCalledWith({
      index: 'logs-endpoint.events.process-default',
      ignore_unavailable: true,
    });
    // Events the delete cannot see yet would survive it.
    expect(refresh.mock.invocationCallOrder[0]).toBeLessThan(
      deleteByQuery.mock.invocationCallOrder[0]
    );
    expect(deleteByQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        index: 'logs-endpoint.events.process-default',
        query: { ids: { values: ids } },
      })
    );
  });
});

describe('seedRuleAndFpAlerts without an entity profile', () => {
  it('throws before it creates anything', async () => {
    const { ctx, fetch, bulk } = setup();

    await expect(
      seedRuleAndFpAlerts(ctx, { ...fixture, id: 'fp-unknown' }, 'unique-4')
    ).rejects.toThrow(/No entity profile/);
    expect(fetch).not.toHaveBeenCalled();
    expect(bulk).not.toHaveBeenCalled();
  });
});
