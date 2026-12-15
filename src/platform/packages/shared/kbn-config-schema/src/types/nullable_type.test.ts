/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Schema } from 'joi';
import { schema } from '../..';

test('returns string value when passed string', () => {
  const type = schema.nullable(schema.string());
  expect(type.validate('test')).toBe('test');
});

test('returns number value when passed number', () => {
  const type = schema.nullable(schema.number());
  expect(type.validate(42)).toBe(42);
});

test('returns boolean value when passed boolean', () => {
  const type = schema.nullable(schema.boolean());
  expect(type.validate(true)).toBe(true);
});

test('returns object value when passed object', () => {
  const type = schema.nullable(
    schema.object({
      foo: schema.number(),
      bar: schema.boolean(),
      baz: schema.string(),
    })
  );
  const object = {
    foo: 666,
    bar: true,
    baz: 'foo bar baz',
  };

  expect(type.validate(object)).toEqual(object);
});

test('returns null if null for string', () => {
  const type = schema.nullable(schema.string());
  expect(type.validate(null)).toBe(null);
});

test('returns null if null for number', () => {
  const type = schema.nullable(schema.number());
  expect(type.validate(null)).toBe(null);
});

test('returns null if null for boolean', () => {
  const type = schema.nullable(schema.boolean());
  expect(type.validate(null)).toBe(null);
});

test('accepts null without validating the contained type', () => {
  const validate = jest.fn();
  const type = schema.nullable(schema.any({ validate }));

  expect(type.validate(null)).toBe(null);
  expect(validate).not.toHaveBeenCalled();
  expect(type.validate('foo')).toBe('foo');
  expect(validate).toHaveBeenCalledWith('foo');
});

test('does not expose the null shortcut in describe()', () => {
  // Same serialization as the Saved Objects model version snapshots: key order and function sources matter.
  const serialize = (joiSchema: Schema) =>
    JSON.stringify(joiSchema.describe(), (key, value) =>
      typeof value === 'function' ? value.toString() : value
    );
  const joiSchema = schema.nullable(schema.object({ foo: schema.string() })).getSchema();
  const withoutShortcut = joiSchema.$_setFlag('_acceptNull', undefined) as unknown as Schema;

  expect(joiSchema.$_getFlag('_acceptNull')).toBe(true);
  expect(withoutShortcut.$_getFlag('_acceptNull')).toBeUndefined();
  expect(serialize(joiSchema)).toBe(serialize(withoutShortcut));
});

test('keeps rejecting null when the underlying schema explicitly forbids it', () => {
  const joiSchema = schema.nullable(schema.string()).getSchema().invalid(null);

  expect(joiSchema.validate(null).error).toBeDefined();
  expect(joiSchema.validate('foo').error).toBeUndefined();
});

test('keeps the validate callback of a conditional that selects the nullable type', () => {
  const type = schema.object({
    a: schema.boolean(),
    b: schema.conditional(
      schema.siblingRef('a'),
      true,
      schema.nullable(schema.string()),
      schema.string(),
      { validate: (value) => (value === null ? 'null is not allowed' : undefined) }
    ),
  });

  expect(() => type.validate({ a: true, b: null })).toThrowErrorMatchingInlineSnapshot(
    `"[b]: null is not allowed"`
  );
  expect(type.validate({ a: true, b: 'foo' })).toEqual({ a: true, b: 'foo' });
});

test('returns null if undefined for string', () => {
  const type = schema.nullable(schema.string());
  expect(type.validate(undefined)).toBe(null);
});

test('returns null if undefined for number', () => {
  const type = schema.nullable(schema.number());
  expect(type.validate(undefined)).toBe(null);
});

test('returns null if undefined for boolean', () => {
  const type = schema.nullable(schema.boolean());
  expect(type.validate(undefined)).toBe(null);
});

test('returns null even if contained type has a default value', () => {
  const type = schema.nullable(
    schema.string({
      defaultValue: 'abc',
    })
  );

  expect(type.validate(undefined)).toBe(null);
});

test('validates contained type', () => {
  const type = schema.nullable(schema.string({ maxLength: 1 }));

  expect(() => type.validate('foo')).toThrowErrorMatchingInlineSnapshot(`
    "types that failed validation:
    - [0]: value has length [3] but it must have a maximum length of [1].
    - [1]: expected value to equal [null]"
  `);
});

test('validates basic type', () => {
  const type = schema.nullable(schema.string());

  expect(() => type.validate(666)).toThrowErrorMatchingInlineSnapshot(`
    "types that failed validation:
    - [0]: expected value of type [string] but got [number]
    - [1]: expected value to equal [null]"
  `);
});

test('validates type in object', () => {
  const type = schema.object({
    foo: schema.nullable(schema.string({ maxLength: 1 })),
    bar: schema.nullable(schema.boolean()),
  });

  expect(type.validate({ foo: 'a' })).toEqual({ foo: 'a', bar: null });
  expect(type.validate({ foo: null })).toEqual({ foo: null, bar: null });
  expect(type.validate({})).toEqual({ foo: null, bar: null });
  expect(type.validate({ bar: null })).toEqual({ foo: null, bar: null });
});

test('validates type errors in object', () => {
  const type = schema.object({
    foo: schema.nullable(schema.string({ maxLength: 1 })),
    bar: schema.nullable(schema.boolean()),
  });

  expect(() => type.validate({ foo: 'ab' })).toThrowErrorMatchingInlineSnapshot(`
    "[foo]: types that failed validation:
    - [foo.0]: value has length [2] but it must have a maximum length of [1].
    - [foo.1]: expected value to equal [null]"
  `);
});

test('includes namespace in failure', () => {
  const type = schema.nullable(schema.string({ maxLength: 1 }));

  expect(() => type.validate('foo', {}, 'foo-namespace')).toThrowErrorMatchingInlineSnapshot(`
    "[foo-namespace]: types that failed validation:
    - [foo-namespace.0]: value has length [3] but it must have a maximum length of [1].
    - [foo-namespace.1]: expected value to equal [null]"
  `);
});
