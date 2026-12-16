/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createSeededRandom } from '../random';
import type { FieldsEngine } from './engine';
import { createFieldsEngine, renderTemplate } from './engine';
import type { FieldsSpec } from './spec';

const createEngine = (spec: Partial<FieldsSpec>, seed = 1): FieldsEngine =>
  createFieldsEngine({ fields: [], cases: [], ...spec }, createSeededRandom(seed));

/** Resolves many items and tallies the cases they got. */
const countCases = (engine: FieldsEngine, context = {}, items = 2000): Record<string, number> => {
  const counts: Record<string, number> = {};
  for (let item = 0; item < items; item++) {
    const { caseName = 'none' } = engine.resolve(engine.roll(0), context, 'logs');
    counts[caseName] = (counts[caseName] ?? 0) + 1;
  }
  return counts;
};

describe('renderTemplate', () => {
  it('fills placeholders, and leaves nothing for a field that is absent', () => {
    expect(
      renderTemplate('{{ user }} from {{client.ip}} {{tags}} {{missing}}.', {
        user: 'ada',
        'client.ip': '10.0.0.1',
        tags: ['a', 'b'],
      })
    ).toBe('ada from 10.0.0.1 ["a","b"] .');
  });
});

describe('createFieldsEngine', () => {
  it('gives every signal of an event the same values', () => {
    const engine = createEngine({ fields: [{ name: 'request.id', type: 'uuid' }] });
    const roll = engine.roll(0);

    const { attributes } = engine.resolve(roll, {}, 'logs');
    expect(Object.keys(attributes)).toEqual(['request.id']);
    expect(engine.resolve(roll, {}, 'traces').attributes).toEqual(attributes);
    expect(engine.resolve(roll, {}, 'docs').attributes).toEqual(attributes);
  });

  it('leaves a field out as often as its presence says', () => {
    const engine = createEngine({ fields: [{ name: 'a', value: 1, presence: 0.25 }] });
    const present = Array.from({ length: 2000 }, () => engine.roll(0)).filter(({ values }) =>
      values.has('a')
    ).length;

    expect(present).toBeGreaterThan(400);
    expect(present).toBeLessThan(600);
  });

  it('puts only fields with few values on metrics, unless told otherwise', () => {
    const engine = createEngine({
      fields: [
        { name: 'tier', values: ['free', 'pro'] },
        { name: 'client.ip', type: 'ip' },
        { name: 'shard', type: 'int', signals: ['metrics'] },
        { name: 'note', value: 'x', signals: ['logs'] },
      ],
    });
    const roll = engine.roll(0);

    expect(Object.keys(engine.resolve(roll, {}, 'metrics').attributes)).toEqual(['tier', 'shard']);
    expect(Object.keys(engine.resolve(roll, {}, 'logs').attributes)).toEqual([
      'tier',
      'client.ip',
      'note',
    ]);
    expect(Object.keys(engine.resolve(roll, {}, 'traces').attributes)).toEqual([
      'tier',
      'client.ip',
    ]);
  });

  it('gives each case its share of the items', () => {
    const counts = countCases(
      createEngine({
        cases: [
          { name: 'rare', weight: 0.1 },
          { name: 'common', weight: 0.5 },
        ],
      })
    );

    expect(counts.rare).toBeGreaterThan(150);
    expect(counts.rare).toBeLessThan(250);
    expect(counts.common).toBeGreaterThan(900);
    expect(counts.common).toBeLessThan(1100);
    expect(counts.none).toBe(2000 - counts.rare - counts.common);
  });

  it('applies a case only to items its `when` matches', () => {
    const engine = createEngine({
      cases: [
        { name: 'all_payments', weight: 1, when: { 'service.name': ['payment', 'billing'] } },
      ],
    });

    expect(countCases(engine, { 'service.name': 'payment' }, 10)).toEqual({ all_payments: 10 });
    expect(countCases(engine, { 'service.name': 'cart' }, 10)).toEqual({ none: 10 });
    expect(countCases(engine, {}, 10)).toEqual({ none: 10 });
  });

  it('matches `when` against generated fields too, comparing as text', () => {
    const engine = createEngine({
      fields: [{ name: 'status', value: 200 }],
      cases: [{ name: 'ok', weight: 1, when: { status: '200' } }],
    });

    expect(countCases(engine, {}, 5)).toEqual({ ok: 5 });
  });

  it('lets a case override fields, message and level', () => {
    const engine = createEngine({
      body: 'ok {{user}}',
      level: 'info',
      fields: [
        { name: 'user', value: 'ada' },
        { name: 'status', value: 200 },
      ],
      cases: [
        {
          name: 'failed',
          weight: 1,
          set: { status: 'n/a', retried: true },
          body: '{{user}} failed with {{status}} at {{service.name}}',
          level: 'error',
        },
      ],
    });

    expect(engine.resolve(engine.roll(0), { 'service.name': 'auth' }, 'logs')).toEqual({
      attributes: { user: 'ada', status: 'n/a', retried: true },
      body: 'ada failed with n/a at auth',
      level: 'error',
      caseName: 'failed',
    });
  });

  it('uses the message and level of the file when no case applies', () => {
    const engine = createEngine({ body: 'hello {{user}}', level: 'debug' });

    expect(engine.resolve(engine.roll(0), { user: 'ada' }, 'logs')).toMatchObject({
      body: 'hello ada',
      level: 'debug',
      caseName: undefined,
    });
  });

  it('draws resource fields once per emitter', () => {
    const engine = createEngine({
      fields: [
        { name: 'region', scope: 'resource', values: ['eu', 'us', 'ap'] },
        { name: 'client.ip', type: 'ip' },
      ],
    });

    expect(engine.resourceFieldNames).toEqual(['region']);
    expect(engine.resourceValues('pod-a')).toBe(engine.resourceValues('pod-a'));
    expect(Object.keys(engine.resourceValues('pod-b'))).toEqual(['region']);
    expect([...engine.roll(0).values.keys()]).toEqual(['client.ip']);
  });

  it('remembers the case an item was made for', () => {
    const engine = createEngine({});
    const item = engine.tag({ id: 1 }, 'slow');

    expect(engine.caseOf(item)).toBe('slow');
    expect(engine.caseOf(engine.tag({ id: 2 }, undefined))).toBeUndefined();
  });
});
