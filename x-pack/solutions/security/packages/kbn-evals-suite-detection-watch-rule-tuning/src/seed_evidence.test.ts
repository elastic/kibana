/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { cleanupSeededArtifacts, seedRuleAndFpAlerts } from '../evals/seed_fp_cluster';
import { validProposal } from './evaluators';

const spec = readFileSync(join(__dirname, '../evals/rule_tuning_decision.spec.ts'), 'utf8');
const FIXTURES = [
  ...spec.matchAll(/id: '(fp-[^']+)',\s*expected: '(\w+)',\s*ruleType: '(\w+)'/g),
].map(([, id, expected, ruleType]) => ({ id, expected, ruleType }));

type Doc = Record<string, unknown>;

const RULE_UUID = 'rule-uuid-from-create-response';

const setup = ({ createResponse = { id: RULE_UUID, revision: 1 }, bulkError = false } = {}) => {
  const fetch = jest.fn(async (_path: string, options?: Record<string, unknown>) =>
    options?.method === 'POST' ? createResponse : {}
  );
  const bulk = jest.fn(async (_params: { operations: Doc[] }) => ({
    errors: bulkError,
    items: bulkError ? [{ index: { error: { type: 'boom' } } }] : [],
  }));
  const deleteByQuery = jest.fn(async () => ({}));
  const log = { info: jest.fn(), warning: jest.fn() };
  const ctx = { fetch, esClient: { bulk, deleteByQuery }, log } as unknown as Parameters<
    typeof seedRuleAndFpAlerts
  >[0];
  return { ctx, fetch, bulk, deleteByQuery, log };
};

const seed = async (id: string) => {
  const fixture = FIXTURES.find((f) => f.id === id)!;
  const { ctx, fetch, bulk } = setup();
  const { evidence } = await seedRuleAndFpAlerts(ctx, fixture, `${id}-1-1`);
  const create = fetch.mock.calls.find(([, o]) => o?.method === 'POST')!;
  return {
    evidence,
    rule: JSON.parse(create[1]!.body as string),
    docs: bulk.mock.calls[0][0].operations.filter((op) => 'kibana.alert.rule.uuid' in op),
  };
};

const get = (doc: Doc, path: string): unknown =>
  path.split('.').reduce<unknown>((value, key) => (value as Doc | undefined)?.[key], doc);

/** Evaluates the subset of KQL the fixtures use: `and`, `f:v`, `f:(a or b)`, `f:*`, `f>=n`. */
const matches = (doc: Doc, query: string): boolean =>
  query.split(' and ').every((clause) => {
    const range = clause.match(/^([\w.]+)>=(\d+)$/);
    if (range) return Number(get(doc, range[1])) >= Number(range[2]);
    const [, field, value] = clause.match(/^([\w.]+):(.+)$/)!;
    const actual = get(doc, field);
    if (value === '*') return actual !== undefined;
    return value
      .replace(/^\(|\)$/g, '')
      .split(' or ')
      .includes(String(actual));
  });

describe('seeded alert evidence', () => {
  it('parses all 39 fixtures', () => {
    expect(FIXTURES).toHaveLength(39);
  });

  // Threshold alerts are aggregates, and EQL and ES|QL are not KQL.
  const KQL_EVENT_FIXTURES = FIXTURES.filter((f) => ['query', 'new_terms'].includes(f.ruleType));

  it.each(KQL_EVENT_FIXTURES.map((f) => f.id))(
    '%s: every alert matches its own rule query',
    async (id) => {
      const { rule, docs } = await seed(id);
      expect(docs.filter((doc) => !matches(doc, rule.query))).toEqual([]);
    }
  );

  it('shows the command lines, parents, ports and files that the query fixtures turn on', async () => {
    const has = async (id: string, path: string) => {
      const { docs } = await seed(id);
      expect(docs.filter((d) => get(d, path) === undefined)).toHaveLength(0);
    };
    await has('fp-overbroad-query', 'process.command_line');
    await has('fp-overbroad-query', 'process.parent.name');
    await has('fp-overbroad-wildcard-cmd', 'process.command_line');
    await has('fp-overbroad-port-range', 'destination.port');
    await has('fp-overbroad-parent-any', 'process.parent.name');
    await has('fp-overbroad-ext-match', 'file.path');
  });

  it('seeds service accounts for the fixture that blames service accounts', async () => {
    const { docs } = await seed('fp-overbroad-any-user');
    expect(docs.filter((d) => !String(get(d, 'user.name')).startsWith('svc_'))).toEqual([]);
  });

  const KQL_RULE_FIXTURES = FIXTURES.filter((f) => !['eql', 'esql'].includes(f.ruleType));

  it.each(KQL_RULE_FIXTURES.map((f) => f.id))(
    '%s: its own rule query is a valid query proposal',
    async (id) => {
      const { rule } = await seed(id);
      const { metadata } = await validProposal.evaluate!({
        output: { change_type: 'query', proposed_query: rule.query },
        metadata: { ruleType: rule.type },
      } as never);
      expect(metadata).toMatchObject({ payloadValid: rule.type !== 'machine_learning' });
    }
  );

  it.each(FIXTURES.map((f) => f.id))('%s: alerts carry no fixture id or label', async (id) => {
    const { docs } = await seed(id);
    const visible = JSON.stringify(docs.map(({ 'kibana.alert.uuid': _, ...doc }) => doc));
    expect(visible).not.toContain(id);
    expect(visible).not.toMatch(/eval-seed|change_type|risk_score"?:?\s*(exception|manual)/);
  });

  it('refuses a create response without an id instead of seeding the fixture id as the uuid', async () => {
    const { ctx, bulk } = setup({ createResponse: {} as never });
    await expect(seedRuleAndFpAlerts(ctx, FIXTURES[0], `${FIXTURES[0].id}-1`)).rejects.toThrow(
      /no id/
    );
    expect(bulk).not.toHaveBeenCalled();
  });

  it('removes the rule and alerts when indexing fails midway', async () => {
    const { ctx, fetch, deleteByQuery } = setup({ bulkError: true });
    await expect(seedRuleAndFpAlerts(ctx, FIXTURES[0], 'u')).rejects.toThrow(/bulk indexing/);
    expect(deleteByQuery).toHaveBeenCalled();
    // one stale-rule delete before create, one cleanup delete after the failure
    expect(fetch.mock.calls.filter(([, o]) => o?.method === 'DELETE')).toHaveLength(2);
  });

  it('tells the judge the rule window and investigation fields the model can see', async () => {
    const { rule, evidence } = await seed('fp-host-exception');
    expect(evidence.rule).toMatchObject({ from: 'now-10m', interval: '5m' });
    expect(evidence.rule).toMatchObject({ from: rule.from, interval: rule.interval });
    expect(evidence.rule).toMatchObject({
      investigation_fields: { field_names: ['kibana.alert.original_time'] },
    });
    expect(evidence.rule).toMatchObject({ investigation_fields: rule.investigation_fields });
  });

  it('reports a failed cleanup', async () => {
    const { ctx, log } = setup();
    ctx.esClient.deleteByQuery = jest.fn(async () => {
      throw new Error('cluster_block');
    });
    await cleanupSeededArtifacts(ctx, RULE_UUID, 'eval-rt-x');
    expect(log.warning).toHaveBeenCalledWith(expect.stringContaining('cluster_block'));
  });

  const seedAll = () =>
    Promise.all(FIXTURES.map(async (fixture) => ({ ...fixture, ...(await seed(fixture.id)) })));

  const strings = (value: unknown): string[] => {
    if (typeof value === 'string') return [value];
    return value && typeof value === 'object' ? Object.values(value).flatMap(strings) : [];
  };

  it('gives the rules labelled risk_score an ATT&CK mapping', async () => {
    for (const { expected, rule } of await seedAll()) {
      if (expected === 'risk_score') {
        expect(rule.threat).not.toHaveLength(0);
      }
    }
  });

  it('does not make high severity a marker of the rules labelled risk_score', async () => {
    const lowValue = (await seedAll()).filter(({ expected }) => expected === 'risk_score');
    const scores = Object.fromEntries(
      lowValue.map(({ id, rule }) => [id, `${rule.severity}/${rule.risk_score}`])
    );
    expect(scores).toMatchObject({
      'fp-low-value-devtools': 'medium/40',
      'fp-low-value-archive': 'medium/40',
      'fp-low-value-risk': 'high/73',
    });
  });

  it('tells the judge the alert status and close reason the model can see', async () => {
    for (const { docs, evidence } of await seedAll()) {
      expect(evidence.alerts).toEqual(docs);
      for (const alert of evidence.alerts) {
        expect(alert).toHaveProperty(['kibana.alert.workflow_status'], 'closed');
        expect(alert).toHaveProperty(['kibana.alert.workflow_reason']);
      }
    }
  });

  it('uses mappings and high severity across several expected classes', async () => {
    const seeded = await seedAll();
    const classes = (has: (rule: Doc) => boolean) =>
      new Set(seeded.filter(({ rule }) => has(rule)).map(({ expected }) => expected));
    expect(
      [...classes((rule) => (rule.threat as unknown[] | undefined)?.length! > 0)].sort()
    ).toEqual(['exception', 'manual', 'query', 'risk_score', 'threshold']);
    expect([...classes((rule) => rule.severity === 'high')].sort()).toEqual([
      'exception',
      'query',
      'risk_score',
      'threshold',
    ]);
  });

  it('gives the alerts and the judge the same rule scoring as the rule itself', async () => {
    for (const { rule, docs, evidence } of await seedAll()) {
      const { severity, risk_score: riskScore, threat } = rule;
      expect(evidence.rule).toMatchObject({
        severity,
        risk_score: riskScore,
        threat,
      });
      for (const doc of docs) {
        expect(doc).toMatchObject({
          'kibana.alert.severity': severity,
          'kibana.alert.risk_score': riskScore,
        });
      }
    }
  });

  it('puts no fixture id or hint at the label in any rule field', async () => {
    for (const { id, rule } of await seedAll()) {
      const visible = strings(rule).join('\n');
      expect(visible).not.toContain(id);
      expect(visible).not.toMatch(
        /low[- ](value|priority)|downgrade|risk.?score|noise|noisy|routine|benign|sanctioned|unremarkable|exception|manual|change_type|eval-seed/i
      );
    }
  });
});
