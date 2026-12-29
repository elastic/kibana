/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { cleanupSeededArtifacts, seedRuleAndFpAlerts } from '../evals/seed_fp_cluster';

/** The product's own emitters, so a seeded alert cannot drift from what a rule writes. */
const RULE_TYPES =
  '../../../plugins/security_solution/server/lib/detection_engine/rule_types' as const;
const reasons = jest.requireActual(`${RULE_TYPES}/utils/reason_formatters`);
const { transformBucketIntoHit } = jest.requireActual(
  `${RULE_TYPES}/threshold/bulk_create_threshold_signals`
);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Doc = Record<string, any>;

const seed = async (id: string, ruleType: string) => {
  const fetch = jest.fn(async (_path: string, options?: Doc) =>
    options?.method === 'POST' ? { id: 'rule-uuid', revision: 1 } : {}
  );
  const bulk = jest.fn(async (_params: { operations: Doc[] }) => ({ errors: false, items: [] }));
  const log = { info: jest.fn(), warning: jest.fn() };
  const ctx = { fetch, esClient: { bulk }, log } as unknown as Parameters<
    typeof seedRuleAndFpAlerts
  >[0];
  await seedRuleAndFpAlerts(ctx, { id, ruleType, expected: 'x' }, `${id}-1`);
  const create = fetch.mock.calls.find(([, o]) => o?.method === 'POST')!;
  return {
    rule: JSON.parse(create[1]!.body as string) as Doc,
    docs: bulk.mock.calls[0][0].operations.filter((op) => 'kibana.alert.rule.uuid' in op),
  };
};

const productReason = (builder: string, rule: Doc, doc: Doc) =>
  reasons[builder]({ name: rule.name, severity: rule.severity, mergedDoc: { _source: doc } });

const NEW_TERMS = [
  'fp-suppression-incapable-rule-type',
  'fp-manual-newterms-dns',
  'fp-manual-newterms-proxy',
  'fp-manual-newterms-vpn',
  'fp-manual-newterms-ntp',
];

describe('threshold alerts', () => {
  it.each(['fp-threshold-bruteforce-burst', 'fp-threshold-auditflood'])(
    '%s: one alert per host, shaped like the rule writes it',
    async (id) => {
      const { rule, docs } = await seed(id, 'threshold');
      const hosts = docs.map((d) => d['host.name']);
      expect(hosts).toHaveLength(3);
      expect(new Set(hosts).size).toBe(3);
      for (const doc of docs) {
        const from = doc['kibana.alert.threshold_result'].from;
        const hit = transformBucketIntoHit(
          {
            key: { 'host.name': doc['host.name'] },
            doc_count: 4,
            max_timestamp: { value_as_string: doc['kibana.alert.original_time'] },
            min_timestamp: { value_as_string: from },
          },
          'index',
          new Date(),
          new Date(),
          rule.threshold,
          'rule'
        );
        expect(doc['kibana.alert.threshold_result']).toEqual(
          JSON.parse(JSON.stringify(hit._source.threshold_result))
        );
        expect(Date.parse(from)).toBeLessThan(Date.parse(doc['kibana.alert.original_time']));
        expect(doc['kibana.alert.reason']).toBe(
          productReason('buildReasonMessageForThresholdAlert', rule, hit._source)
        );
        for (const absent of ['user', 'source', 'process', 'message', 'event']) {
          expect(doc).not.toHaveProperty(absent);
        }
      }
      expect(rule.investigation_fields.field_names).toContain(
        'kibana.alert.threshold_result.count'
      );
    }
  );
});

describe('new_terms alerts', () => {
  it.each(NEW_TERMS)('%s: one alert per new term, sharing one entity', async (id) => {
    const { rule, docs } = await seed(id, 'new_terms');
    expect(rule.new_terms_fields).toEqual(['destination.ip']);
    const terms = docs.map((d) => d['kibana.alert.new_terms']);
    expect(terms).toEqual(docs.map((d) => [d.destination.ip]));
    expect(new Set(terms.map(String)).size).toBe(docs.length);
    for (const field of ['host', 'user', 'process']) {
      expect(new Set(docs.map((d) => d[field].name)).size).toBe(1);
    }
    for (const doc of docs) {
      expect(doc).not.toHaveProperty('message');
      expect(doc['kibana.alert.reason']).toBe(
        productReason('buildReasonMessageForNewTermsAlert', rule, doc)
      );
    }
  });
});

describe('eql and esql rules', () => {
  it.each([
    ['fp-overbroad-eql', 'eql', 'buildReasonMessageForEqlAlert'],
    // The product words ES|QL alerts with the new_terms builder.
    ['fp-overbroad-esql', 'esql', 'buildReasonMessageForNewTermsAlert'],
  ])('%s: creates a rule in its own language with event-shaped alerts', async (id, type, build) => {
    const { rule, docs } = await seed(id, type);
    expect(rule).toMatchObject({ type, language: type });
    if (type === 'esql') {
      expect(rule).not.toHaveProperty('index');
      expect(rule.query).toMatch(/^FROM logs-endpoint\.events\.process-default METADATA _id/);
    } else {
      expect(rule.index).toEqual(['logs-endpoint.events.process-default']);
      expect(rule.query).toMatch(/^process where /);
    }
    expect(docs).toHaveLength(5);
    for (const field of ['host', 'user', 'process']) {
      expect(new Set(docs.map((d) => d[field].name)).size).toBe(5);
    }
    // Every command line holds the substring the over-broad query looks for.
    const [, substring] = rule.query.match(/"\*(.+)\*"/)!;
    for (const doc of docs) {
      expect(doc.process.command_line).toContain(substring);
      expect(doc).not.toHaveProperty('message');
      expect(doc['kibana.alert.reason']).toBe(productReason(build, rule, doc));
    }
  });
});

describe('event times', () => {
  const HOUR = 60 * 60 * 1000;

  it.each(['fp-schedule-stale-logins', 'fp-schedule-offhours-batch'])(
    '%s: old events that all arrived shortly before one run',
    async (id) => {
      const { rule, docs } = await seed(id, 'query');
      expect(rule.from).toBe('now-24h');
      expect(rule.investigation_fields.field_names).toContain('event.ingested');
      const ingested = docs.map((d) => Date.parse(d.event?.ingested));
      for (const [i, doc] of docs.entries()) {
        const written = Date.parse(doc['@timestamp']);
        const happened = Date.parse(doc['kibana.alert.original_time']);
        expect(written - happened).toBeGreaterThan(10 * 60 * 1000);
        expect(written - happened).toBeLessThan(24 * HOUR);
        expect(ingested[i]).toBeGreaterThan(happened);
        expect(ingested[i]).toBeLessThanOrEqual(written);
        expect(written - ingested[i]).toBeLessThan(5 * 60 * 1000);
      }
      expect(Math.max(...ingested) - Math.min(...ingested)).toBeLessThan(5 * 60 * 1000);
    }
  );

  it.each(['fp-schedule-stale-logins', 'fp-schedule-offhours-batch'])(
    '%s: recent alerts on old events, visible through investigation_fields',
    async (id) => {
      const { rule, docs } = await seed(id, 'query');
      expect(rule.investigation_fields.field_names).toContain('kibana.alert.original_time');
      for (const doc of docs) {
        expect(Date.now() - Date.parse(doc['@timestamp'])).toBeLessThan(60_000);
      }
      expect(
        docs.map((d) =>
          Math.round(
            (Date.parse(d['@timestamp']) - Date.parse(d['kibana.alert.original_time'])) / HOUR
          )
        )
      ).toEqual([20, 16, 12, 8, 4]);
      expect(JSON.stringify([rule, docs])).not.toMatch(
        /stale|lookback|too (wide|broad)|late|schedul/i
      );
    }
  );

  it('asks every rule for the event time, so the field marks no label', async () => {
    const { rule, docs } = await seed('fp-host-exception', 'query');
    expect(rule.investigation_fields.field_names).toEqual(['kibana.alert.original_time']);
    for (const doc of docs) {
      const age = Date.parse(doc['@timestamp']) - Date.parse(doc['kibana.alert.original_time']);
      expect(age).toBeGreaterThan(0);
      expect(age).toBeLessThan(5 * 60_000);
    }
  });
});

describe('cleanupSeededArtifacts exception list', () => {
  const list = { id: 'list-1', type: 'rule_default', namespace_type: 'single' };

  const run = async (exceptionsList: Doc[], failing = false) => {
    const fetch = jest.fn(async (path: string, options?: Doc) => {
      if (failing && path === '/api/exception_lists') throw new Error('boom');
      return options?.method === 'GET' ? { exceptions_list: exceptionsList } : {};
    });
    const log = { info: jest.fn(), warning: jest.fn() };
    const ctx = {
      fetch,
      log,
      esClient: { deleteByQuery: jest.fn(async () => ({})) },
    } as unknown as Parameters<typeof cleanupSeededArtifacts>[0];
    await cleanupSeededArtifacts(ctx, 'rule-uuid', 'eval-rt-x');
    return { calls: fetch.mock.calls, log };
  };
  const listDeletes = (calls: Array<[string, Doc?]>) =>
    calls.filter(([path, o]) => path === '/api/exception_lists' && o?.method === 'DELETE');

  it('deletes the list of the seeded rule before the rule itself', async () => {
    const { calls } = await run([{ id: 'shared', type: 'detection' }, list]);
    expect(calls[0][1]).toMatchObject({ method: 'GET', query: { id: 'rule-uuid' } });
    expect(listDeletes(calls)).toEqual([
      [
        '/api/exception_lists',
        expect.objectContaining({ query: { id: 'list-1', namespace_type: 'single' } }),
      ],
    ]);
    expect(calls[calls.length - 1][0]).toContain('/api/detection_engine/rules?');
  });

  it('leaves other lists alone', async () => {
    const { calls } = await run([{ id: 'shared', type: 'detection' }]);
    expect(listDeletes(calls)).toEqual([]);
  });

  it('reports a failed delete and still deletes the rule', async () => {
    const { calls, log } = await run([list], true);
    expect(log.warning).toHaveBeenCalledWith(expect.stringContaining('boom'));
    expect(calls[calls.length - 1][1]).toMatchObject({ method: 'DELETE' });
  });
});
