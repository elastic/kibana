/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loadFixture } from './__fixtures__/load_fixture';
import {
  assertConditionalValuesAreValid,
  isConditionalNode,
  selectConditionalBranch,
  usesConditionalValues,
  validateConditionalNode,
} from './conditional_values';
import { parseDeclarativeConnectorSpec } from './parse_declarative_connector_spec';

const fail = (message: string): never => {
  throw new Error(message);
};
const read = (values: Record<string, unknown>) => (path: string) =>
  path.split('.').reduce<unknown>((current, segment) => (current as never)?.[segment], values);

describe('isConditionalNode', () => {
  it('only reserves the three exact directive keys', () => {
    expect(isConditionalNode({ $ifSet: 'input.a', value: 1 })).toBe(true);
    expect(isConditionalNode({ $when: 'input.a', value: 1 })).toBe(true);
    expect(isConditionalNode({ $switch: 'input.a', cases: { x: 1 } })).toBe(true);
    expect(isConditionalNode({ $filter: "name eq 'a'" })).toBe(false);
    expect(isConditionalNode(['$when'])).toBe(false);
    expect(isConditionalNode('$when')).toBe(false);
    expect(isConditionalNode(null)).toBe(false);
  });
});

describe('validateConditionalNode', () => {
  it.each([
    [{ $ifSet: 'input.a', value: 1 }, undefined],
    [{ $ifSet: 'input.a', value: 1, default: 2 }, undefined],
    [{ $when: 'config.flag', value: 1 }, undefined],
    [{ $switch: 'input.a', cases: { x: 1 } }, undefined],
    [{ $switch: 'input.a', cases: { x: 1 }, default: 2 }, undefined],
    [{ $ifSet: 'input.a' }, '$ifSet requires a "value".'],
    [{ $ifSet: 'input.a', default: 2 }, '$ifSet requires a "value".'],
    [{ $when: 'input.a' }, '$when requires a "value".'],
    [{ $switch: 'input.a' }, '$switch requires a non-empty "cases" object.'],
    [{ $switch: 'input.a', cases: {} }, '$switch requires a non-empty "cases" object.'],
    [{ $switch: 'input.a', cases: [] }, '$switch requires a non-empty "cases" object.'],
    [{ $ifSet: 'input.a', value: 1, $foo: 2 }, '$ifSet does not support the key "$foo"'],
    [{ $ifSet: 'input.a', value: 1, extra: 2 }, '$ifSet does not support the key "extra"'],
    [{ $when: 'input.a', value: 1, default: 2 }, '$when does not support the key "default"'],
    [{ $switch: 'input.a', cases: { x: 1 }, value: 2 }, '$switch does not support the key "value"'],
    [{ $ifSet: 'input.a', $when: 'input.b', value: 1 }, 'may use only one of'],
    [{ $ifSet: 'response.a', value: 1 }, 'Conditions cannot read the response'],
    [{ $ifSet: 'input', value: 1 }, 'must name an input or config path'],
    [{ $ifSet: '{{ input.a }}', value: 1 }, 'must name an input or config path'],
    [{ $ifSet: 7, value: 1 }, 'must name an input or config path'],
    [{ $ifSet: 'input.__proto__.x', value: 1 }, 'unsafe path segment "__proto__"'],
  ])('validates %j', (node, expected) => {
    const message = validateConditionalNode(node);
    if (expected === undefined) {
      expect(message).toBeUndefined();
    } else {
      expect(message).toContain(expected);
    }
  });
});

describe('selectConditionalBranch', () => {
  const select = (node: Record<string, unknown>, values: Record<string, unknown>) =>
    selectConditionalBranch(node, read(values), fail);

  it('$ifSet keeps the value for any set input, including false, 0 and empty string', () => {
    const node = { $ifSet: 'input.a', value: 'v' };
    for (const a of [false, 0, '', null, 'x']) {
      expect(select(node, { input: { a } })).toEqual({ selected: true, value: 'v' });
    }
    expect(select(node, { input: {} })).toEqual({ selected: false });
  });

  it('$ifSet falls back to the default only for an unset input', () => {
    const node = { $ifSet: 'input.a', value: 'v', default: 'D' };
    for (const a of [false, 0, '', null, 'x']) {
      expect(select(node, { input: { a } })).toEqual({ selected: true, value: 'v' });
    }
    expect(select(node, { input: {} })).toEqual({ selected: true, value: 'D' });
  });

  it('$when keeps the value only for true', () => {
    const node = { $when: 'input.a', value: 'v' };
    expect(select(node, { input: { a: true } })).toEqual({ selected: true, value: 'v' });
    expect(select(node, { input: { a: false } })).toEqual({ selected: false });
    expect(select(node, { input: {} })).toEqual({ selected: false });
    expect(() => select(node, { input: { a: 'yes' } })).toThrow('must resolve to a boolean');
  });

  it('$switch matches cases by string form and falls back to the default', () => {
    const node = { $switch: 'input.a', cases: { true: 'T', 3: 'three', hi: 'H' }, default: 'D' };
    expect(select(node, { input: { a: true } })).toEqual({ selected: true, value: 'T' });
    expect(select(node, { input: { a: 3 } })).toEqual({ selected: true, value: 'three' });
    expect(select(node, { input: { a: 'hi' } })).toEqual({ selected: true, value: 'H' });
    expect(select(node, { input: { a: 'other' } })).toEqual({ selected: true, value: 'D' });
    expect(select(node, { input: {} })).toEqual({ selected: true, value: 'D' });
  });

  it('$switch drops the value without a default and ignores inherited case names', () => {
    const node = { $switch: 'input.a', cases: { x: 1 } };
    expect(select(node, { input: { a: 'y' } })).toEqual({ selected: false });
    expect(select(node, { input: { a: 'toString' } })).toEqual({ selected: false });
    expect(() => select(node, { input: { a: { x: 1 } } })).toThrow('string, number or boolean');
  });

  it('can read config', () => {
    expect(select({ $when: 'config.beta', value: 1 }, { config: { beta: true } })).toEqual({
      selected: true,
      value: 1,
    });
  });
});

describe('assertConditionalValuesAreValid', () => {
  it('names the action and finds nested malformed nodes', () => {
    expect(() =>
      assertConditionalValuesAreValid('ping', { body: [{ a: { $when: 'input.a' } }] }, fail)
    ).toThrow('Action "ping": $when requires a "value".');
    expect(() =>
      assertConditionalValuesAreValid(
        'ping',
        { query: { a: { $ifSet: 'input.a', value: 1, default: { $when: 'input.b' } } } },
        fail
      )
    ).toThrow('Action "ping": $when requires a "value".');
  });
});

describe('usesConditionalValues', () => {
  it('is true for the conditional fixture and false for specs without them', () => {
    expect(
      usesConditionalValues(
        parseDeclarativeConnectorSpec(loadFixture('conditional-values-1.0.yaml'))
      )
    ).toBe(true);
    expect(
      usesConditionalValues(parseDeclarativeConnectorSpec(loadFixture('abuseipdb-1.1.yaml')))
    ).toBe(false);
  });
});
