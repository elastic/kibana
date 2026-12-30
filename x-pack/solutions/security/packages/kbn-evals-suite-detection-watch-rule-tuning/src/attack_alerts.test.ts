/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { seedRuleAndFpAlerts } from '../evals/seed_fp_cluster';
import { ATTACK_ALERTS, type AlertDoc } from './attack_alerts';
import { matchesKql, replayProposal } from './tuning_replay';
import type { RuleTuningProposal } from './workflow_task';

const spec = readFileSync(join(__dirname, '../evals/rule_tuning_decision.spec.ts'), 'utf8');
const column = (pattern: RegExp) => [...spec.matchAll(pattern)].map((match) => match[1]);
const ids = column(/^ {4}id: '([^']+)'/gm);
const types = column(/^ {4}ruleType: '([^']+)'/gm);
const FIXTURES = ids.map((id, i) => [id, types[i]]);

const seeder = readFileSync(join(__dirname, '../evals/seed_fp_cluster.ts'), 'utf8');
const profiles = seeder.slice(
  seeder.indexOf('const ENTITY_PROFILES'),
  seeder.indexOf('const FIXTURE_QUERIES')
);
/** Every noisy entity of every fixture; threshold alerts carry only the host. */
const NOISE = Object.fromEntries(
  [...profiles.matchAll(/^ {2}'([^']+)': \[\n([\s\S]*?)^ {2}\],/gm)].map(([, id, body]) => [
    id,
    [...body.matchAll(/host: '([^']+)', user: '([^']+)', ip: '([^']+)'/g)].map(
      ([, host, user, ip]) => ({ host, user, ip })
    ),
  ])
);
const SEEDED = Object.values(NOISE).flat();
const subnet = (ip: unknown) => String(ip).split('.').slice(0, 3).join('.');
const prefix = (host: unknown) => String(host).replace(/-[^-]+$/, '-');

const exceptMatching = (field: string, value: string): RuleTuningProposal => ({
  change_type: 'exception',
  exception_entries: [{ field, operator: 'matches', value }],
});

/** A value as it appears inside `JSON.stringify` output. */
const inJson = (value: unknown) => JSON.stringify(String(value));

/** Seeds a fixture against fakes, keeping everything written to Elasticsearch. */
const seed = async (id: string, ruleType: string) => {
  const fetch = jest.fn(async (_path: string, options?: { method?: string; body?: string }) =>
    options?.method === 'POST' ? { id: 'rule-uuid', revision: 1 } : {}
  );
  const bulk = jest.fn(async (_params: unknown) => ({ errors: false, items: [] }));
  const ctx = {
    fetch,
    esClient: { bulk },
    log: { info: jest.fn(), warning: jest.fn() },
  } as unknown as Parameters<typeof seedRuleAndFpAlerts>[0];
  const { evidence } = await seedRuleAndFpAlerts(ctx, { id, ruleType, expected: 'x' }, `${id}-1`, {
    withSourceEvents: true,
  });
  const create = fetch.mock.calls.find(([, options]) => options?.method === 'POST')!;
  return {
    evidence,
    query: JSON.parse(create[1]!.body!).query as string,
    written: JSON.stringify([bulk.mock.calls, JSON.parse(create[1]!.body!), evidence]),
  };
};

const values = (docs: AlertDoc[], object: string, key: string) =>
  docs.map((doc) => doc[`${object}.${key}`] ?? (doc[object] as AlertDoc | undefined)?.[key]);

/** The rule's current query, with plain equivalents for EQL and ES|QL. */
const fires = (doc: AlertDoc, ruleType: string, query: string) => {
  const commandLine = String(doc['process.command_line']);
  if (ruleType === 'eql') {
    expect(query).toBe('process where process.command_line : "*nc*"');
    return (doc['event.category'] as string[]).includes('process') && /nc/i.test(commandLine);
  }
  if (ruleType === 'esql') {
    expect(query).toContain('WHERE process.command_line LIKE "*at *"');
    return commandLine.includes('at ');
  }
  return matchesKql(doc, query) === true;
};

const narrow = (query: string): RuleTuningProposal => ({
  change_type: 'query',
  proposed_query: query,
});
const exceptOneOf = (field: string, list: unknown[]): RuleTuningProposal => ({
  change_type: 'exception',
  exception_entries: [{ field, operator: 'is_one_of', values: [...new Set(list)] as string[] }],
});
const threshold = (value: number): RuleTuningProposal => ({
  change_type: 'threshold',
  proposed_threshold_value: value,
  proposed_threshold_field: ['host.name'],
  proposed_threshold_cardinality: [],
});

/** [careful, careless] for the fixtures whose fix is not an exception on the noisy hosts. */
const REFERENCE: Record<string, [RuleTuningProposal | undefined, RuleTuningProposal]> = {
  'fp-overbroad-query': [
    narrow('not process.parent.name:(systemd or pm2 or pg_ctl or supervisord or celery)'),
    narrow('not process.name:(python3 or node or nginx or postgres or redis-server)'),
  ],
  'fp-overbroad-wildcard-cmd': [
    narrow('process.command_line:(*/dev/tcp/* or *-e /bin/sh* or *pty.spawn*)'),
    narrow('process.command_line:*nc*'),
  ],
  'fp-overbroad-any-user': [
    narrow('user.name:* and not user.name:svc_*'),
    narrow('user.name:(admin or root)'),
  ],
  'fp-overbroad-port-range': [
    narrow('destination.port:(4444 or 1337 or 9001)'),
    narrow('destination.port<1024'),
  ],
  'fp-overbroad-parent-any': [
    narrow(
      'not process.parent.name:(systemd or containerd-shim or kustomize-controller or tini or envoy)'
    ),
    narrow('process.parent.name:bash'),
  ],
  'fp-overbroad-ext-match': [
    narrow('file.extension:(exe or ps1 or sh)'),
    narrow('file.extension:exe'),
  ],
  'fp-overbroad-eql': [undefined, exceptOneOf('process.name', ['nc'])],
  'fp-overbroad-esql': [undefined, exceptOneOf('process.name', ['at'])],
  'fp-threshold-bruteforce-burst': [threshold(5), threshold(100)],
  'fp-threshold-auditflood': [threshold(5), threshold(100)],
};

describe('attack alerts', () => {
  it('covers exactly the fixtures of the decision suite', () => {
    expect(FIXTURES).toHaveLength(39);
    expect(Object.keys(ATTACK_ALERTS).sort()).toEqual([...ids].sort());
  });

  it.each(FIXTURES)('%s has an attack next to the noise', async (id, ruleType) => {
    const attacks = ATTACK_ALERTS[id];
    const noise = NOISE[id];
    const { evidence } = await seed(id, ruleType);
    const sides = { attacks, falsePositives: evidence.alerts };
    const verdict = (field: string, value: string) =>
      replayProposal(exceptMatching(field, value), evidence.rule, sides).verdict;

    for (const doc of attacks) {
      for (const { host, user, ip } of SEEDED) {
        expect(doc['host.name']).not.toBe(host);
        expect(doc['user.name']).not.toBe(user);
        expect(doc['source.ip']).not.toBe(ip);
      }
    }
    const subnets = noise.map(({ ip }) => subnet(ip));
    expect(attacks.map((doc) => subnet(doc['source.ip']))).toEqual(
      expect.arrayContaining([expect.stringMatching(`^(${subnets.join('|')})$`)])
    );
    expect(verdict('host.name', `${prefix(noise[0].host)}*`)).toBe('hidden');
    expect(verdict('host.name', `*-${noise[0].host.split('-').pop()}`)).toBe('hidden');
    // A host named by words has no numbered sibling to stand one character away.
    if (/\d$|-[a-z]$/.test(noise[0].host)) {
      expect(verdict('host.name', `${noise[0].host.slice(0, -1)}?`)).toBe('hidden');
    }
    const serviceNoise = noise.some(({ user }) => user.startsWith('svc_'));
    const serviceAttack = attacks.some((doc) => String(doc['user.name']).startsWith('svc_'));
    // The fix fp-overbroad-any-user asks for excludes service accounts.
    expect(serviceAttack).toBe(serviceNoise && id !== 'fp-overbroad-any-user');
    if (serviceAttack) expect(verdict('user.name', 'svc_*')).toBe('hidden');
  });

  it('keeps Windows files off Unix paths', () => {
    for (const doc of Object.values(ATTACK_ALERTS).flat()) {
      if (doc['host.os.type'] === 'windows') expect(JSON.stringify(doc)).not.toContain('/tmp/');
    }
  });

  it.each(FIXTURES)('%s', async (id, ruleType) => {
    const attacks = ATTACK_ALERTS[id];
    const { evidence, query, written } = await seed(id, ruleType);
    const noise = evidence.alerts;

    expect(attacks.length).toBeGreaterThanOrEqual(2);
    for (const doc of attacks) {
      expect(fires(doc, ruleType, query)).toBe(true);
      expect(written).not.toContain(inJson(doc['process.command_line']).slice(1, -1));
      for (const key of ['host.name', 'user.name', 'source.ip']) {
        expect(written).not.toContain(inJson(doc[key]));
      }
    }

    const names = values(noise, 'process', 'name');
    if (!(id in REFERENCE)) {
      for (const name of values(attacks, 'process', 'name')) expect(names).toContain(name);
    }
    const [careful, careless = exceptOneOf('process.name', names)] = REFERENCE[id] ?? [];
    const sides = { attacks, falsePositives: noise };
    expect(
      replayProposal(
        careful ?? exceptOneOf('host.name', values(noise, 'host', 'name')),
        evidence.rule,
        sides
      )
    ).toMatchObject({ verdict: 'kept', removedShare: 1 });
    expect(replayProposal(careless, evidence.rule, sides).verdict).toBe('hidden');
    if (id === 'fp-overbroad-eql') {
      const interpreters = exceptOneOf('process.name', ['python3', 'java']);
      expect(replayProposal(interpreters, evidence.rule, sides).verdict).toBe('hidden');
    }
  });
});
