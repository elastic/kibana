/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loadFixture } from './__fixtures__/load_fixture';
import { parseDeclarativeConnectorSpec } from './parse_declarative_connector_spec';
import {
  defaultScopeForRequests,
  findUnknownConditionPaths,
  getActionRequests,
  requestWhenSchema,
  selectRequestVariant,
  usesRequestVariants,
  validateRequestVariantList,
} from './request_variants';
import type { DeclarativeRequestVariant } from './types';

const variants: DeclarativeRequestVariant[] = [
  { when: { set: ['input.a', 'input.b'] }, method: 'GET', path: '/ab' },
  { when: { unset: ['input.a'] }, method: 'POST', path: '/no-a' },
  { when: { set: ['config.flag'] }, method: 'PUT', path: '/flag' },
  { method: 'DELETE', path: '/default' },
];

const pathFor = (input: Record<string, unknown>, config: Record<string, unknown> = {}) =>
  selectRequestVariant(variants, { input, config }).path;

describe('selectRequestVariant', () => {
  it('returns a single request unchanged', () => {
    const request = { method: 'GET' as const, path: '/x' };
    expect(selectRequestVariant(request, { input: {} })).toBe(request);
  });

  it('requires every set input to be set', () => {
    expect(pathFor({ a: 1, b: 2 })).toBe('/ab');
    expect(pathFor({ a: 1 })).toBe('/default');
  });

  it('matches unset inputs', () => {
    expect(pathFor({ b: 2 })).toBe('/no-a');
  });

  it('treats only undefined as unset, and null and falsy values as set, as $ifSet does', () => {
    expect(pathFor({ a: undefined, b: 2 })).toBe('/no-a');
    expect(pathFor({ a: null, b: 2 })).toBe('/ab');
    expect(pathFor({ a: 0, b: '' })).toBe('/ab');
    expect(pathFor({ a: false, b: false })).toBe('/ab');
  });

  it('reads config', () => {
    expect(pathFor({ a: 1 }, { flag: true })).toBe('/flag');
  });

  it('reads nested paths', () => {
    const [selected] = [
      selectRequestVariant(
        [
          { when: { set: ['input.a.b'] }, method: 'GET', path: '/nested' },
          { method: 'GET', path: '/d' },
        ],
        { input: { a: { b: 1 } } }
      ),
    ];
    expect(selected.path).toBe('/nested');
    expect(
      selectRequestVariant(
        [
          { when: { set: ['input.a.b'] }, method: 'GET', path: '/nested' },
          { method: 'GET', path: '/d' },
        ],
        { input: { a: 'text' } }
      ).path
    ).toBe('/d');
  });

  it('picks the first match, not the most specific', () => {
    const selected = selectRequestVariant(
      [
        { when: { set: ['input.a'] }, method: 'GET', path: '/first' },
        { when: { set: ['input.a', 'input.b'] }, method: 'GET', path: '/second' },
        { method: 'GET', path: '/d' },
      ],
      { input: { a: 1, b: 1 } }
    );
    expect(selected.path).toBe('/first');
  });

  it('takes the method of the selected variant and drops `when`', () => {
    const selected = selectRequestVariant(variants, { input: { b: 1 } });
    expect(selected).toEqual({ method: 'POST', path: '/no-a' });
    expect(selected).not.toHaveProperty('when');
  });

  it('does not mutate the variants', () => {
    selectRequestVariant(variants, { input: { b: 1 } });
    expect(variants[1].when).toEqual({ unset: ['input.a'] });
  });

  it('throws when nothing matches', () => {
    expect(() =>
      selectRequestVariant([{ when: { set: ['input.a'] }, method: 'GET', path: '/x' }], {
        input: {},
      })
    ).toThrow('No declarative request variant matches');
  });
});

describe('requestWhenSchema', () => {
  it.each([
    [{ set: ['input.a'] }],
    [{ unset: ['config.b.c'] }],
    [{ set: ['input.a'], unset: ['input.b'] }],
  ])('accepts %j', (when) => {
    expect(requestWhenSchema.safeParse(when).success).toBe(true);
  });

  it.each([
    ['an empty when', {}],
    ['an empty list', { set: [] }],
    ['an unknown operator', { equals: ['input.a'] }],
    ['a root other than input or config', { set: ['env.HOME'] }],
    ['a bare root', { set: ['input'] }],
    ['a template instead of a path', { set: ['{{ input.a }}'] }],
    ['an unsafe segment', { set: ['input.__proto__'] }],
    ['a path both set and unset', { set: ['input.a'], unset: ['input.a'] }],
    ['a non-array', { set: 'input.a' }],
  ])('rejects %s', (_name, when) => {
    expect(requestWhenSchema.safeParse(when).success).toBe(false);
  });
});

describe('validateRequestVariantList', () => {
  const when = { set: ['input.a'] };

  it('accepts conditional variants followed by a default', () => {
    expect(validateRequestVariantList(variants)).toEqual([]);
    expect(validateRequestVariantList([{ method: 'GET', path: '/x' }])).toEqual([]);
  });

  it('refuses an empty list', () => {
    expect(validateRequestVariantList([])).toEqual(['A request list needs at least one request.']);
  });

  it('refuses a last variant with a when', () => {
    expect(validateRequestVariantList([{ when, method: 'GET', path: '/x' }])).toEqual([
      expect.stringContaining('last request must have no "when"'),
    ]);
  });

  it('refuses a default before the last variant', () => {
    expect(
      validateRequestVariantList([
        { method: 'GET', path: '/x' },
        { when, method: 'GET', path: '/y' },
        { method: 'GET', path: '/z' },
      ])
    ).toEqual([expect.stringContaining('Request 0 has no "when"')]);
  });

  it('refuses more than the maximum', () => {
    const many = Array.from({ length: 17 }, () => ({ when, method: 'GET' as const, path: '/x' }));
    expect(validateRequestVariantList([...many, { method: 'GET', path: '/d' }])).toEqual([
      expect.stringContaining('at most 16'),
    ]);
  });
});

describe('findUnknownConditionPaths', () => {
  const schemas = {
    input: { properties: { a: {} } },
    config: { properties: { c: {} } },
  };

  it('returns paths whose first segment is not declared', () => {
    expect(
      findUnknownConditionPaths(
        { set: ['input.a', 'input.typo'], unset: ['config.c', 'config.x'] },
        schemas
      )
    ).toEqual(['input.typo', 'config.x']);
  });

  it('treats a schema without properties as declaring nothing', () => {
    expect(findUnknownConditionPaths({ set: ['input.a'] }, { input: {}, config: {} })).toEqual([
      'input.a',
    ]);
  });
});

describe('helpers', () => {
  it('lists the requests of an action', () => {
    const single = { method: 'GET' as const, path: '/x' };
    expect(getActionRequests({ request: single })).toEqual([single]);
    expect(getActionRequests({ request: variants })).toBe(variants);
  });

  it('derives the default scope from every variant', () => {
    expect(defaultScopeForRequests([{ method: 'GET' }])).toBe('read');
    expect(defaultScopeForRequests([{ method: 'GET' }, { method: 'POST' }])).toBe('write');
    expect(defaultScopeForRequests([{ method: 'POST' }, { method: 'DELETE' }])).toBe('destroy');
  });

  it('reports whether a spec uses request variants', () => {
    expect(
      usesRequestVariants(parseDeclarativeConnectorSpec(loadFixture('request-variants-1.0.yaml')))
    ).toBe(true);
    expect(
      usesRequestVariants(parseDeclarativeConnectorSpec(loadFixture('abuseipdb-1.1.yaml')))
    ).toBe(false);
  });
});
