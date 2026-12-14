/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { schema } from '../..';
import { META_FIELD_X_OAS_GET_ADDITIONAL_PROPERTIES } from '../oas_meta_fields';

test('handles object as input', () => {
  const type = schema.recordOf(schema.string(), schema.string());
  const value = {
    name: 'foo',
  };
  expect(type.validate(value)).toEqual({ name: 'foo' });
});

test('properly parse the value if input is a string', () => {
  const type = schema.recordOf(schema.string(), schema.string());
  const value = `{"name": "foo"}`;
  expect(type.validate(value)).toEqual({ name: 'foo' });
});

test('fails with correct type if parsed input is a plain object', () => {
  const type = schema.recordOf(schema.string(), schema.string());
  const value = `["a", "b"]`;
  expect(() => type.validate(value)).toThrowErrorMatchingInlineSnapshot(
    `"expected value of type [object] but got [Array]"`
  );
});

test('fails when not receiving expected value type', () => {
  const type = schema.recordOf(schema.string(), schema.string());
  const value = {
    name: 123,
  };

  expect(() => type.validate(value)).toThrowErrorMatchingInlineSnapshot(
    `"[name]: expected value of type [string] but got [number]"`
  );
});

test('fails after parsing when not receiving expected value type', () => {
  const type = schema.recordOf(schema.string(), schema.string());
  const value = `{"name": 123}`;

  expect(() => type.validate(value)).toThrowErrorMatchingInlineSnapshot(
    `"[name]: expected value of type [string] but got [number]"`
  );
});

test('fails when not receiving expected key type', () => {
  const type = schema.recordOf(
    schema.oneOf([schema.literal('nickName'), schema.literal('lastName')]),
    schema.string()
  );

  const value = {
    name: 'foo',
  };

  expect(() => type.validate(value)).toThrowErrorMatchingInlineSnapshot(`
    "[key(\\"name\\")]: types that failed validation:
    - [0]: expected value to equal [nickName]
    - [1]: expected value to equal [lastName]"
  `);
});

test('fails after parsing when not receiving expected key type', () => {
  const type = schema.recordOf(
    schema.oneOf([schema.literal('nickName'), schema.literal('lastName')]),
    schema.string()
  );

  const value = `{"name": "foo"}`;

  expect(() => type.validate(value)).toThrowErrorMatchingInlineSnapshot(`
    "[key(\\"name\\")]: types that failed validation:
    - [0]: expected value to equal [nickName]
    - [1]: expected value to equal [lastName]"
  `);
});

test('includes namespace in failure when wrong top-level type', () => {
  const type = schema.recordOf(schema.string(), schema.string());
  expect(() => type.validate([], {}, 'foo-namespace')).toThrowErrorMatchingInlineSnapshot(
    `"[foo-namespace]: expected value of type [object] but got [Array]"`
  );
});

test('includes namespace in failure when wrong value type', () => {
  const type = schema.recordOf(schema.string(), schema.string());
  const value = {
    name: 123,
  };

  expect(() => type.validate(value, {}, 'foo-namespace')).toThrowErrorMatchingInlineSnapshot(
    `"[foo-namespace.name]: expected value of type [string] but got [number]"`
  );
});

test('includes namespace in failure when wrong key type', () => {
  const type = schema.recordOf(schema.string({ minLength: 10 }), schema.string());
  const value = {
    name: 'foo',
  };

  expect(() => type.validate(value, {}, 'foo-namespace')).toThrowErrorMatchingInlineSnapshot(
    `"[foo-namespace.key(\\"name\\")]: value has length [4] but it must have a minimum length of [10]."`
  );
});

test('returns default value if undefined', () => {
  const obj = { foo: 'bar' };

  const type = schema.recordOf(schema.string(), schema.string(), {
    defaultValue: obj,
  });

  expect(type.validate(undefined)).toEqual(obj);
});

test('recordOf within recordOf', () => {
  const type = schema.recordOf(schema.string(), schema.recordOf(schema.string(), schema.number()));
  const value = {
    foo: {
      bar: 123,
    },
  };

  expect(type.validate(value)).toEqual({ foo: { bar: 123 } });
});

test('object within recordOf', () => {
  const type = schema.recordOf(
    schema.string(),
    schema.object({
      bar: schema.number(),
    })
  );
  const value = {
    foo: {
      bar: 123,
    },
  };

  expect(type.validate(value)).toEqual({ foo: { bar: 123 } });
});

test('enforces required object fields within recordOf', () => {
  const type = schema.recordOf(
    schema.string(),
    schema.object({
      bar: schema.object({
        baz: schema.number(),
      }),
    })
  );
  const value = {
    foo: {},
  };

  expect(() => type.validate(value)).toThrowErrorMatchingInlineSnapshot(
    `"[foo.bar.baz]: expected value of type [number] but got [undefined]"`
  );
});

test('error preserves full path', () => {
  const type = schema.object({
    grandParentKey: schema.object({
      parentKey: schema.recordOf(schema.string({ minLength: 2 }), schema.number()),
    }),
  });

  expect(() =>
    type.validate({ grandParentKey: { parentKey: { a: 'some-value' } } })
  ).toThrowErrorMatchingInlineSnapshot(
    `"[grandParentKey.parentKey.key(\\"a\\")]: value has length [1] but it must have a minimum length of [2]."`
  );

  expect(() =>
    type.validate({ grandParentKey: { parentKey: { ab: 'some-value' } } })
  ).toThrowErrorMatchingInlineSnapshot(
    `"[grandParentKey.parentKey.ab]: expected value of type [number] but got [string]"`
  );
});

describe('#extendsDeep', () => {
  const type = schema.recordOf(schema.string(), schema.object({ foo: schema.string() }));

  test('objects with unknown attributes are kept when extending with unknowns=allow', () => {
    const allowSchema = type.extendsDeep({ unknowns: 'allow' });
    const result = allowSchema.validate({ key: { foo: 'test', bar: 'test' } });
    expect(result).toEqual({ key: { foo: 'test', bar: 'test' } });
  });

  test('objects with unknown attributes are dropped when extending with unknowns=ignore', () => {
    const ignoreSchema = type.extendsDeep({ unknowns: 'ignore' });
    const result = ignoreSchema.validate({ key: { foo: 'test', bar: 'test' } });
    expect(result).toEqual({ key: { foo: 'test' } });
  });

  test('objects with unknown attributes fail validation when extending with unknowns=forbid', () => {
    const forbidSchema = type.extendsDeep({ unknowns: 'forbid' });
    expect(() =>
      forbidSchema.validate({ key: { foo: 'test', bar: 'test' } })
    ).toThrowErrorMatchingInlineSnapshot(
      `"[key.bar]: Additional properties are not allowed ('bar' was unexpected)"`
    );
  });
});

describe('nested unknowns', () => {
  // we don't allow strip unknowns in oneOf for now because joi
  // doesn't allow it in joi.alternatives and we use that for oneOf
  test('cant strip unknown keys in oneOf so it should throw an error', () => {
    const type = schema.recordOf(
      schema.oneOf([schema.literal('a'), schema.literal('b')]),
      schema.string()
    );

    expect(() =>
      type.validate(
        {
          a: 'abc',
          x: 'def',
        },
        void 0,
        void 0,
        { stripUnknownKeys: true }
      )
    ).toThrowErrorMatchingInlineSnapshot(`
      "[key(\\"x\\")]: types that failed validation:
      - [0]: expected value to equal [a]
      - [1]: expected value to equal [b]"
    `);
  });

  test('should strip unknown nested keys if stripUnkownKeys is true in validate', () => {
    const type = schema.recordOf(
      schema.string(),
      schema.object({
        a: schema.string(),
      })
    );

    expect(
      type.validate(
        {
          x: {
            a: '123',
            b: 'should be stripped',
          },
        },
        void 0,
        void 0,
        { stripUnknownKeys: true }
      )
    ).toStrictEqual({
      x: {
        a: '123',
      },
    });
  });

  test('should strip unknown nested keys if unknowns is ignore in the schema', () => {
    const type = schema.recordOf(
      schema.string(),
      schema.object({
        a: schema.string(),
      }),
      { unknowns: 'ignore' }
    );

    expect(
      type.validate(
        {
          x: {
            a: '123',
            b: 'should be stripped',
          },
        },
        void 0,
        void 0,
        {}
      )
    ).toStrictEqual({
      x: {
        a: '123',
      },
    });
  });

  test('should strip unknown keys in object inside map inside record when stripUnkownKeys is true', () => {
    const type = schema.recordOf(
      schema.string(),
      schema.mapOf(
        schema.string(),
        schema.object({
          a: schema.string(),
        })
      )
    );

    const value = {
      record1: new Map([
        ['key1', { a: '123', b: 'should be stripped' }],
        ['key2', { a: '456', extra: 'remove this' }],
      ]),
    };

    const expected = {
      record1: new Map([
        ['key1', { a: '123' }],
        ['key2', { a: '456' }],
      ]),
    };

    expect(type.validate(value, void 0, void 0, { stripUnknownKeys: true })).toStrictEqual(
      expected
    );
  });

  test('should strip unknown keys in object inside map inside record when unkowns is ignore', () => {
    const type = schema.recordOf(
      schema.string(),
      schema.mapOf(
        schema.string(),
        schema.object({
          a: schema.string(),
        })
      ),
      { unknowns: 'ignore' }
    );

    const value = {
      record1: new Map([
        ['key1', { a: '123', b: 'should be stripped' }],
        ['key2', { a: '456', extra: 'remove this' }],
      ]),
    };

    const expected = {
      record1: new Map([
        ['key1', { a: '123' }],
        ['key2', { a: '456' }],
      ]),
    };

    expect(type.validate(value, void 0, void 0, {})).toStrictEqual(expected);
  });
});

test('meta', () => {
  const stringSchema = schema.string();
  const type = schema.recordOf(schema.string(), stringSchema);
  const result = type
    .getSchema()
    .describe()
    .metas![0][META_FIELD_X_OAS_GET_ADDITIONAL_PROPERTIES]();

  expect(result).toBe(stringSchema.getSchema());
});

describe('#minSize', () => {
  test('returns value when enough entries', () => {
    expect(
      schema.recordOf(schema.string(), schema.string(), { minSize: 1 }).validate({ a: 'foo' })
    ).toEqual({ a: 'foo' });
  });

  test('returns error when fewer entries', () => {
    expect(() =>
      schema.recordOf(schema.string(), schema.string(), { minSize: 2 }).validate({ a: 'foo' })
    ).toThrowErrorMatchingInlineSnapshot(`"record size is [1], but cannot be smaller than [2]"`);
  });
});

describe('#maxSize', () => {
  test('returns value when few enough entries', () => {
    expect(
      schema.recordOf(schema.string(), schema.string(), { maxSize: 2 }).validate({ a: 'foo' })
    ).toEqual({ a: 'foo' });
  });

  test('returns error when more entries', () => {
    expect(() =>
      schema
        .recordOf(schema.string(), schema.string(), { maxSize: 1 })
        .validate({ a: 'foo', b: 'bar' })
    ).toThrowErrorMatchingInlineSnapshot(`"record size is [2], but cannot be greater than [1]"`);
  });

  test('rejects an oversized record before validating any entry', () => {
    const validateValue = jest.fn();
    const type = schema.recordOf(schema.string(), schema.string({ validate: validateValue }), {
      maxSize: 1,
    });

    expect(() => type.validate({ a: 'foo', b: 'bar' })).toThrow();
    expect(validateValue).not.toHaveBeenCalled();
  });

  test('rejects an oversized record before validating any entry, even with abortEarly: false', () => {
    const validateValue = jest.fn();
    const joiSchema = schema
      .recordOf(schema.string(), schema.string({ validate: validateValue }), { maxSize: 1 })
      .getSchema();

    const { error } = joiSchema.validate({ a: 'foo', b: 'bar' }, { abortEarly: false });
    expect(error?.message).toBe('record size is [2], but cannot be greater than [1]');
    expect(validateValue).not.toHaveBeenCalled();
  });

  test('rejects an invalid limit when building the schema', () => {
    expect(() =>
      schema.recordOf(schema.string(), schema.string(), { maxSize: -1 }).getSchema()
    ).toThrow(/maxSize/);
    expect(() =>
      schema.recordOf(schema.string(), schema.string(), { minSize: 1.5 }).getSchema()
    ).toThrow(/minSize/);
  });

  test('rejects a numeric string limit when building the schema', () => {
    const options = JSON.parse('{ "maxSize": "2" }');
    expect(() => schema.recordOf(schema.string(), schema.string(), options).getSchema()).toThrow(
      /maxSize/
    );
  });

  test('rejects minSize greater than maxSize when building the schema', () => {
    expect(() =>
      schema.recordOf(schema.string(), schema.string(), { minSize: 2, maxSize: 1 }).getSchema()
    ).toThrowErrorMatchingInlineSnapshot(`"minSize [2] cannot be greater than maxSize [1]"`);
  });

  test('accepts equal minSize and maxSize', () => {
    const type = schema.recordOf(schema.string(), schema.string(), { minSize: 0, maxSize: 0 });
    expect(type.validate({})).toEqual({});
    expect(() => type.validate({ a: 'foo' })).toThrowErrorMatchingInlineSnapshot(
      `"record size is [1], but cannot be greater than [0]"`
    );
  });

  test('applies to records parsed from a JSON string', () => {
    expect(() =>
      schema
        .recordOf(schema.string(), schema.string(), { maxSize: 1 })
        .validate('{"a":"1","b":"2"}')
    ).toThrowErrorMatchingInlineSnapshot(`"record size is [2], but cannot be greater than [1]"`);
  });

  test('includes the path when nested', () => {
    const type = schema.object({
      nested: schema.recordOf(schema.string(), schema.string(), { maxSize: 1 }),
    });
    expect(() =>
      type.validate({ nested: { a: 'foo', b: 'bar' } })
    ).toThrowErrorMatchingInlineSnapshot(
      `"[nested]: record size is [2], but cannot be greater than [1]"`
    );
  });
});

test('rejects arrays whose prototype is Object.prototype', () => {
  const type = schema.recordOf(schema.string(), schema.string());
  const value = Object.setPrototypeOf(['foo'], Object.prototype);
  expect(() => type.validate(value)).toThrowErrorMatchingInlineSnapshot(
    `"expected value of type [object] but got [Array]"`
  );
});

describe('recursive values', () => {
  const node = schema.object(
    { name: schema.string(), children: schema.maybe(schema.arrayOf(schema.lazy('node'))) },
    { meta: { id: 'node' } }
  );
  const type = schema.recordOf(schema.string(), node);

  test('validates values using schema.lazy', () => {
    const value = { a: { name: 'x', children: [{ name: 'y' }] } };
    expect(type.validate(value)).toEqual(value);
  });

  test('reports unresolvable links as entry validation errors', () => {
    const invalid = schema.recordOf(
      schema.string(),
      schema.object({ child: schema.maybe(schema.lazy('missing')) })
    );
    expect(() => invalid.validate({ a: { child: {} } })).toThrowErrorMatchingInlineSnapshot(
      `"[a]: \\"child\\" contains link reference \\"ref:local:missing\\" which is outside of schema boundaries"`
    );
  });

  test('resolves links against the value schema when another schema shares its id', () => {
    const extended = node.extends({ extra: schema.string() });
    const withBoth = schema.object({ a: node, r: schema.recordOf(schema.string(), extended) });

    expect(() =>
      withBoth.validate({
        a: { name: 'a', children: [{ name: 'b' }] },
        r: { k: { name: 'c', extra: 'e', children: [{ name: 'd' }] } },
      })
    ).toThrowErrorMatchingInlineSnapshot(
      `"[r.k.children.0.extra]: expected value of type [string] but got [undefined]"`
    );
  });

  test('reports the full path of errors in nested values', () => {
    expect(() =>
      type.validate({ a: { name: 'x', children: [{ name: 1 }] } })
    ).toThrowErrorMatchingInlineSnapshot(
      `"[a.children.0.name]: expected value of type [string] but got [number]"`
    );
  });
});

test('handles references', () => {
  const type = schema.recordOf(
    schema.string(),
    schema.conditional(
      schema.contextRef('scenario'),
      'context',
      schema.object({
        value: schema.string({ defaultValue: schema.contextRef('context_value') }),
        sibling: schema.string({ defaultValue: 'sibling#1' }),
      }),
      schema.object({
        value: schema.string({ defaultValue: schema.siblingRef('sibling') }),
        sibling: schema.string({ defaultValue: 'sibling#1' }),
      })
    )
  );

  expect(type.validate({ key: {} }, { scenario: 'context', context_value: 'context#1' })).toEqual({
    key: { value: 'context#1', sibling: 'sibling#1' },
  });
  expect(type.validate({ key: {} }, { scenario: 'sibling', context_value: 'context#1' })).toEqual({
    key: { value: 'sibling#1', sibling: 'sibling#1' },
  });
});
