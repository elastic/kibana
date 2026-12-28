/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PackScenario } from './pack';
import { planRecords } from './render';
import { clearStreams, packNameOf, pruneOptional, rejectedKeys } from './render_pack';
import type { Stack } from './stack';
import type { VariantKind } from './schema';

const scenario = (
  ruleId: string,
  name: string,
  truth: 'attack' | 'benign',
  variantKind: VariantKind,
  optional = true
): PackScenario => ({
  ...(truth === 'benign' ? { baseScenarioId: `${ruleId}-attack`, twinClass: 'hard' as const } : {}),
  id: `${ruleId}-${name}`,
  rule: { ruleId, version: 1, kind: 'aws', type: 'query' },
  builder: 'aws',
  truth,
  provenance: 'llm-drafted',
  variantKind,
  fields: { 'event.action': 'X' },
  changedIndicators: [],
  hour: 3,
  variants: [{}, { 'user.name': 'second' }],
  ...(optional ? { optional } : {}),
});

const FULL_RULE = (ruleId: string, optional = true): PackScenario[] => [
  scenario(ruleId, 'attack', 'attack', 'base', optional),
  scenario(ruleId, 'stealth', 'attack', 'base', optional),
  scenario(ruleId, 'twin-a', 'benign', 'lookalike', optional),
  scenario(ruleId, 'twin-b', 'benign', 'routine_admin', optional),
  scenario(ruleId, 'twin-c', 'benign', 'benign_but_alarming', optional),
];

const keysOf = (scenarios: PackScenario[], except: string[] = []): Set<string> =>
  new Set(
    planRecords(scenarios)
      .map((entry) => entry.key)
      .filter((key) => !except.includes(key))
  );

describe('pruneOptional', () => {
  it('keeps a generated rule only when its attack and enough twins fired in every variant', () => {
    const scenarios = FULL_RULE('rule-ok');
    const { keepScenarios, dropped } = pruneOptional(planRecords(scenarios), keysOf(scenarios));
    expect(keepScenarios.size).toBe(5);
    expect(dropped).toEqual([]);
  });

  it('drops the whole rule when its attack scenario did not fire, so no orphan twins remain', () => {
    const scenarios = FULL_RULE('rule-no-attack');
    const fired = keysOf(scenarios, ['rule-no-attack-attack#0']);
    const { keepScenarios, dropped } = pruneOptional(planRecords(scenarios), fired);
    expect(keepScenarios.size).toBe(0);
    expect(dropped).toHaveLength(1);
  });

  it('drops a scenario unless every one of its variants fired', () => {
    const scenarios = [
      ...FULL_RULE('rule-partial'),
      scenario('rule-partial', 'twin-d', 'benign', 'documented_false_positive'),
    ];
    const fired = keysOf(scenarios, ['rule-partial-twin-c#1']);
    const { keepScenarios } = pruneOptional(planRecords(scenarios), fired);
    expect(keepScenarios.has('rule-partial-twin-c')).toBe(false);
    expect(keepScenarios.has('rule-partial-twin-a')).toBe(true);
  });

  it('drops the rule when fewer than three twins survive, since criterion 3 would fail', () => {
    const scenarios = FULL_RULE('rule-few-twins');
    const fired = keysOf(scenarios, ['rule-few-twins-twin-c#0']);
    const { keepScenarios, dropped } = pruneOptional(planRecords(scenarios), fired);
    expect(keepScenarios.size).toBe(0);
    expect(dropped[0]).toContain('too few twins');
  });

  it('drops the rule when its surviving twins are all of one kind', () => {
    const scenarios = [
      ...FULL_RULE('rule-one-kind').slice(0, 4),
      scenario('rule-one-kind', 'twin-d', 'benign', 'lookalike'),
    ].map((entry) =>
      entry.truth === 'benign' ? { ...entry, variantKind: 'lookalike' as const } : entry
    );
    const { keepScenarios } = pruneOptional(planRecords(scenarios), keysOf(scenarios));
    expect(keepScenarios.size).toBe(0);
  });

  it('never prunes a hand-authored rule, so a miss there stays a failure', () => {
    const scenarios = FULL_RULE('rule-authored', false);
    const fired = keysOf(scenarios, ['rule-authored-attack#0']);
    const { keepScenarios, dropped } = pruneOptional(planRecords(scenarios), fired);
    expect(keepScenarios.size).toBe(5);
    expect(dropped).toEqual([]);
  });
});

describe('rejectedKeys', () => {
  it('maps a failed bulk item back to the scenario variant that owns the event', () => {
    const planned = planRecords([scenario('rule-a', 'attack', 'attack', 'base')]);
    const response = {
      errors: true,
      items: [{ create: { status: 201 } }, { create: { status: 400, error: { type: 'x' } } }],
    };
    expect(rejectedKeys(response, planned)).toEqual(new Set(['rule-a-attack#1']));
  });

  it('counts each event of a burst, so a failure in the third event is not mis-assigned', () => {
    const burst = {
      ...scenario('rule-b', 'attack', 'attack', 'base'),
      burst: { count: 3, spreadSeconds: 5 },
    };
    const planned = planRecords([burst]);
    const items = [
      { create: { status: 201 } },
      { create: { status: 201 } },
      { create: { status: 201 } },
      { create: { status: 201 } },
      { create: { status: 201 } },
      { create: { status: 400, error: { type: 'x' } } },
    ];
    expect(rejectedKeys({ errors: true, items }, planned)).toEqual(new Set(['rule-b-attack#1']));
  });
});

describe('clearStreams', () => {
  const stackWith = (
    answer: (method: string, path: string) => Record<string, unknown>
  ): { stack: Stack; calls: string[] } => {
    const calls: string[] = [];
    const stack: Stack = {
      es: async (method, path) => {
        calls.push(`${method} ${path.split('?')[0]}`);
        return answer(method, path);
      },
      bulk: async () => ({}),
      kibana: async () => ({}),
    };
    return { stack, calls };
  };

  it('treats a stream that does not exist yet as empty, so a fresh stack renders', async () => {
    const { stack } = stackWith(() => {
      throw new Error('POST /logs-aws.cloudtrail-default/_delete_by_query failed with 404: gone');
    });
    await expect(
      clearStreams(stack, ['logs-aws.cloudtrail-default'], false)
    ).resolves.toBeUndefined();
  });

  it('still fails on any other error, so a broken stack is not mistaken for an empty one', async () => {
    const { stack } = stackWith(() => {
      throw new Error('POST /logs-aws.cloudtrail-default/_delete_by_query failed with 500: boom');
    });
    await expect(clearStreams(stack, ['logs-aws.cloudtrail-default'], false)).rejects.toThrow(
      '500'
    );
  });

  it('names every stream it is about to delete in full, so the reset is not mistaken for a cleanup of test bed events', async () => {
    const { stack, calls } = stackWith(() => ({}));
    const said: string[] = [];
    await clearStreams(stack, ['logs-a-default', 'logs-b-default'], true, (m) => said.push(m));
    expect(said).toEqual([
      '--reset-streams deletes these whole data streams: logs-a-default, logs-b-default',
    ]);
    expect(calls).toEqual([
      'DELETE /_data_stream/logs-a-default',
      'DELETE /_data_stream/logs-b-default',
    ]);
  });

  it('refuses when events that are not the test bed own remain in the stream', async () => {
    const { stack } = stackWith((_method, path) => (path.endsWith('_count') ? { count: 3 } : {}));
    await expect(clearStreams(stack, ['logs-okta.system-default'], false)).rejects.toThrow(
      'still holds 3 events'
    );
  });
});

describe('packNameOf', () => {
  it('accepts the two packs', () => {
    expect([packNameOf('main'), packNameOf('novelty')]).toEqual(['main', 'novelty']);
  });

  it('rejects a typo instead of rendering the main pack, which would reset its streams', () => {
    expect(() => packNameOf('noveltY')).toThrow(
      '--pack must be one of main, novelty, volume, got "noveltY"'
    );
  });
});
