/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createSeededRandom } from '../random';
import { createValueGenerator, isMetricDimension } from './generators';
import type { GeneratorSpec } from './spec';

const NOW = Date.UTC(2026, 11, 16, 10, 0, 0);

const generate = (spec: GeneratorSpec, count = 200) => {
  const next = createValueGenerator(spec, createSeededRandom(3));
  return Array.from({ length: count }, () => next(NOW));
};

describe('createValueGenerator', () => {
  it('returns a constant as it is, null included', () => {
    expect(generate({ value: { nested: [1, 'two'] } }, 1)).toEqual([{ nested: [1, 'two'] }]);
    expect(generate({ value: null }, 1)).toEqual([null]);
  });

  it('picks listed values by weight', () => {
    const values = generate({ values: [{ value: 'common', weight: 9 }, 'rare'] }, 1000);
    const common = values.filter((value) => value === 'common').length;

    expect(new Set(values)).toEqual(new Set(['common', 'rare']));
    expect(common).toBeGreaterThan(850);
    expect(common).toBeLessThan(950);
  });

  it('keeps numbers within their bounds', () => {
    const ints = generate({ type: 'int', min: 3, max: 5 });
    const doubles = generate({ type: 'double', min: 10, max: 11 });

    expect(new Set(ints)).toEqual(new Set([3, 4, 5]));
    expect(doubles.every((value) => typeof value === 'number' && value >= 10 && value <= 11)).toBe(
      true
    );
  });

  it('generates addresses, ids and booleans in their usual form', () => {
    expect(generate({ type: 'ip' }, 20).every((ip) => /^(\d{1,3}\.){3}\d{1,3}$/.test(String(ip))));
    for (const uuid of generate({ type: 'uuid' }, 20)) {
      expect(uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
    expect(new Set(generate({ type: 'bool' }))).toEqual(new Set([true, false]));
  });

  it('draws strings from a fixed population when given a cardinality', () => {
    const users = generate({ type: 'string', prefix: 'user-', cardinality: 10 });

    expect(new Set(users).size).toBe(10);
    expect(users.every((user) => /^user-\d$/.test(String(user)))).toBe(true);
  });

  it('generates random strings of the asked length otherwise', () => {
    expect(generate({ type: 'string', length: 12 }, 1)[0]).toMatch(/^[a-z0-9]{12}$/);
  });

  it.each([
    [undefined, '2026-12-16T10:00:00.000Z'],
    ['iso' as const, '2026-12-16T10:00:00.000Z'],
    ['epoch_millis' as const, NOW],
    ['epoch_seconds' as const, NOW / 1000],
  ])('writes the time of the item as %s', (format, expected) => {
    expect(generate({ type: 'timestamp', format }, 1)).toEqual([expected]);
  });

  it('builds arrays and objects from their members', () => {
    const [list] = generate({ type: 'array', length: 3, of: { type: 'int', min: 1, max: 1 } }, 1);
    const [record] = generate(
      {
        type: 'object',
        fields: [
          { name: 'id', value: 7 },
          { name: 'tags', type: 'array', length: 1, of: { value: 'a' } },
        ],
      },
      1
    );

    expect(list).toEqual([1, 1, 1]);
    expect(record).toEqual({ id: 7, tags: ['a'] });
  });

  it('repeats itself for the same seed', () => {
    expect(generate({ type: 'uuid' }, 5)).toEqual(generate({ type: 'uuid' }, 5));
  });
});

describe('isMetricDimension', () => {
  it.each<[GeneratorSpec, boolean]>([
    [{ values: ['a', 'b'] }, true],
    [{ value: 'a' }, true],
    [{ type: 'bool' }, true],
    [{ type: 'ip' }, false],
    [{ type: 'int' }, false],
    [{ value: ['a'] }, false],
    [{ value: null }, false],
  ])('%j: %s', (spec, expected) => {
    expect(isMetricDimension(spec)).toBe(expected);
  });
});
