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
  const type = schema.mapOf(schema.string(), schema.string());
  const value = {
    name: 'foo',
  };
  const expected = new Map([['name', 'foo']]);

  expect(type.validate(value)).toEqual(expected);
});

test('properly parse the value if input is a string', () => {
  const type = schema.mapOf(schema.string(), schema.string());
  const value = `{"name": "foo"}`;
  const expected = new Map([['name', 'foo']]);

  expect(type.validate(value)).toEqual(expected);
});

test('fails if string input cannot be parsed', () => {
  const type = schema.mapOf(schema.string(), schema.string());
  expect(() => type.validate(`invalidjson`)).toThrowErrorMatchingInlineSnapshot(
    `"could not parse map value from json input"`
  );
});

test('fails with correct type if parsed input is not an object', () => {
  const type = schema.mapOf(schema.string(), schema.string());
  expect(() => type.validate('[1,2,3]')).toThrowErrorMatchingInlineSnapshot(
    `"expected value of type [Map] or [object] but got [Array]"`
  );
});

test('fails when not receiving expected value type', () => {
  const type = schema.mapOf(schema.string(), schema.string());
  const value = {
    name: 123,
  };

  expect(() => type.validate(value)).toThrowErrorMatchingInlineSnapshot(
    `"[name]: expected value of type [string] but got [number]"`
  );
});

test('fails after parsing when not receiving expected value type', () => {
  const type = schema.mapOf(schema.string(), schema.string());
  const value = `{"name": 123}`;

  expect(() => type.validate(value)).toThrowErrorMatchingInlineSnapshot(
    `"[name]: expected value of type [string] but got [number]"`
  );
});

test('fails when not receiving expected key type', () => {
  const type = schema.mapOf(schema.number(), schema.string());
  const value = {
    name: 'foo',
  };

  expect(() => type.validate(value)).toThrowErrorMatchingInlineSnapshot(
    `"[key(\\"name\\")]: expected value of type [number] but got [string]"`
  );
});

test('fails after parsing when not receiving expected key type', () => {
  const type = schema.mapOf(schema.number(), schema.string());
  const value = `{"name": "foo"}`;

  expect(() => type.validate(value)).toThrowErrorMatchingInlineSnapshot(
    `"[key(\\"name\\")]: expected value of type [number] but got [string]"`
  );
});

test('includes namespace in failure when wrong top-level type', () => {
  const type = schema.mapOf(schema.string(), schema.string());
  expect(() => type.validate([], {}, 'foo-namespace')).toThrowErrorMatchingInlineSnapshot(
    `"[foo-namespace]: expected value of type [Map] or [object] but got [Array]"`
  );
});

test('includes namespace in failure when wrong value type', () => {
  const type = schema.mapOf(schema.string(), schema.string());
  const value = {
    name: 123,
  };

  expect(() => type.validate(value, {}, 'foo-namespace')).toThrowErrorMatchingInlineSnapshot(
    `"[foo-namespace.name]: expected value of type [string] but got [number]"`
  );
});

test('includes namespace in failure when wrong key type', () => {
  const type = schema.mapOf(schema.number(), schema.string());
  const value = {
    name: 'foo',
  };

  expect(() => type.validate(value, {}, 'foo-namespace')).toThrowErrorMatchingInlineSnapshot(
    `"[foo-namespace.key(\\"name\\")]: expected value of type [number] but got [string]"`
  );
});

test('returns default value if undefined', () => {
  const obj = new Map([['foo', 'bar']]);

  const type = schema.mapOf(schema.string(), schema.string(), {
    defaultValue: obj,
  });

  expect(type.validate(undefined)).toEqual(obj);
});

test('mapOf within mapOf', () => {
  const type = schema.mapOf(schema.string(), schema.mapOf(schema.string(), schema.number()));
  const value = {
    foo: {
      bar: 123,
    },
  };
  const expected = new Map([['foo', new Map([['bar', 123]])]]);

  expect(type.validate(value)).toEqual(expected);
});

test('object within mapOf', () => {
  const type = schema.mapOf(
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
  const expected = new Map([['foo', { bar: 123 }]]);

  expect(type.validate(value)).toEqual(expected);
});

test('enforces required object fields within mapOf', () => {
  const type = schema.mapOf(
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
      parentKey: schema.mapOf(schema.string({ minLength: 2 }), schema.number()),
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

test('meta', () => {
  const stringSchema = schema.string();
  const type = schema.mapOf(schema.string(), stringSchema);
  const result = type
    .getSchema()
    .describe()
    .metas![0][META_FIELD_X_OAS_GET_ADDITIONAL_PROPERTIES]();

  expect(result).toBe(stringSchema.getSchema());
});

describe('#extendsDeep', () => {
  describe('#keyType', () => {
    const type = schema.mapOf(schema.string(), schema.object({ foo: schema.string() }));

    test('objects with unknown attributes are kept when extending with unknowns=allow', () => {
      const allowSchema = type.extendsDeep({ unknowns: 'allow' });
      const result = allowSchema.validate({ key: { foo: 'test', bar: 'test' } });
      expect(result.get('key')).toEqual({ foo: 'test', bar: 'test' });
    });

    test('objects with unknown attributes are dropped when extending with unknowns=ignore', () => {
      const ignoreSchema = type.extendsDeep({ unknowns: 'ignore' });
      const result = ignoreSchema.validate({ key: { foo: 'test', bar: 'test' } });
      expect(result.get('key')).toEqual({ foo: 'test' });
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
});

describe('nested unknowns', () => {
  // we don't allow strip unknowns in oneOf for now because joi
  // doesn't allow it in joi.alternatives and we use that for oneOf
  test('cant strip unknown keys in oneOf so it should throw an error', () => {
    const type = schema.mapOf(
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
    const type = schema.mapOf(
      schema.string(),
      schema.object({
        a: schema.string(),
      })
    );

    const value = {
      x: {
        a: '123',
        b: 'should be stripped',
      },
    };
    const expected = new Map([['x', { a: '123' }]]);

    expect(type.validate(value, void 0, void 0, { stripUnknownKeys: true })).toStrictEqual(
      expected
    );
  });

  test('should strip unknown nested keys if unknowns is ignore in the schema', () => {
    const type = schema.mapOf(
      schema.string(),
      schema.object({
        a: schema.string(),
      }),
      { unknowns: 'ignore' }
    );

    const value = {
      x: {
        a: '123',
        b: 'should be stripped',
      },
    };
    const expected = new Map([['x', { a: '123' }]]);

    expect(type.validate(value, void 0, void 0, {})).toStrictEqual(expected);
  });

  test('should strip unknown keys in object inside record inside map when stripUnkownKeys is true', () => {
    const type = schema.mapOf(
      schema.string(),
      schema.recordOf(
        schema.string(),
        schema.object({
          a: schema.string(),
        })
      )
    );

    const value = new Map([
      [
        'key1',
        {
          record1: { a: '123', b: 'should be stripped' },
          record2: { a: '456', extra: 'remove this' },
        },
      ],
    ]);

    const expected = new Map([
      [
        'key1',
        {
          record1: { a: '123' },
          record2: { a: '456' },
        },
      ],
    ]);

    expect(type.validate(value, void 0, void 0, { stripUnknownKeys: true })).toStrictEqual(
      expected
    );
  });

  test('should strip unknown keys in object inside record inside map when unkowns is ignore', () => {
    const type = schema.mapOf(
      schema.string(),
      schema.recordOf(
        schema.string(),
        schema.object({
          a: schema.string(),
        })
      ),
      { unknowns: 'ignore' }
    );

    const value = new Map([
      [
        'key1',
        {
          record1: { a: '123', b: 'should be stripped' },
          record2: { a: '456', extra: 'remove this' },
        },
      ],
    ]);

    const expected = new Map([
      [
        'key1',
        {
          record1: { a: '123' },
          record2: { a: '456' },
        },
      ],
    ]);

    expect(type.validate(value, void 0, void 0, {})).toStrictEqual(expected);
  });
});

describe('#minSize', () => {
  test('returns value when enough entries', () => {
    expect(
      schema.mapOf(schema.string(), schema.string(), { minSize: 1 }).validate({ a: 'foo' })
    ).toEqual(new Map([['a', 'foo']]));
  });

  test('returns error when fewer entries', () => {
    expect(() =>
      schema.mapOf(schema.string(), schema.string(), { minSize: 2 }).validate({ a: 'foo' })
    ).toThrowErrorMatchingInlineSnapshot(`"map size is [1], but cannot be smaller than [2]"`);
  });
});

describe('#maxSize', () => {
  test('returns value when few enough entries', () => {
    expect(
      schema.mapOf(schema.string(), schema.string(), { maxSize: 2 }).validate({ a: 'foo' })
    ).toEqual(new Map([['a', 'foo']]));
  });

  test('returns error when more entries', () => {
    expect(() =>
      schema.mapOf(schema.string(), schema.string(), { maxSize: 1 }).validate(
        new Map([
          ['a', 'foo'],
          ['b', 'bar'],
        ])
      )
    ).toThrowErrorMatchingInlineSnapshot(`"map size is [2], but cannot be greater than [1]"`);
  });

  test('uses the options as they were when the schema was created', () => {
    const options = { maxSize: 1 };
    const type = schema.mapOf(schema.string(), schema.string(), options);
    options.maxSize = 10;

    expect(() => type.validate({ a: 'foo', b: 'bar' })).toThrowErrorMatchingInlineSnapshot(
      `"map size is [2], but cannot be greater than [1]"`
    );
  });

  test('rejects an oversized object before reading its values', () => {
    const readValue = jest.fn(() => 'bar');
    const value = Object.defineProperty({ a: 'foo' }, 'b', { enumerable: true, get: readValue });
    const type = schema.mapOf(schema.string(), schema.string(), { maxSize: 1 });

    expect(() => type.validate(value)).toThrowErrorMatchingInlineSnapshot(
      `"map size is [2], but cannot be greater than [1]"`
    );
    expect(readValue).not.toHaveBeenCalled();
  });

  test('rejects an oversized map before validating any entry', () => {
    const validateValue = jest.fn();
    const type = schema.mapOf(schema.string(), schema.string({ validate: validateValue }), {
      maxSize: 1,
    });

    expect(() => type.validate({ a: 'foo', b: 'bar' })).toThrow();
    expect(validateValue).not.toHaveBeenCalled();
  });

  test('rejects a numeric string limit when building the schema', () => {
    const options = JSON.parse('{ "maxSize": "2" }');
    expect(() => schema.mapOf(schema.string(), schema.string(), options).getSchema()).toThrow(
      /maxSize/
    );
  });

  test('rejects minSize greater than maxSize when building the schema', () => {
    expect(() =>
      schema.mapOf(schema.string(), schema.string(), { minSize: 2, maxSize: 1 }).getSchema()
    ).toThrowErrorMatchingInlineSnapshot(`"minSize [2] cannot be greater than maxSize [1]"`);
  });

  test('accepts equal minSize and maxSize', () => {
    const type = schema.mapOf(schema.string(), schema.string(), { minSize: 1, maxSize: 1 });
    expect(type.validate({ a: 'foo' })).toEqual(new Map([['a', 'foo']]));
  });
});

test('validates recursive values using schema.lazy', () => {
  const node = schema.object(
    { name: schema.string(), children: schema.maybe(schema.arrayOf(schema.lazy('node'))) },
    { meta: { id: 'node' } }
  );
  const type = schema.mapOf(schema.string(), node);
  const entry = { name: 'x', children: [{ name: 'y' }] };

  expect(type.validate({ a: entry })).toEqual(new Map([['a', entry]]));

  const extended = node.extends({ extra: schema.string() });
  const withBoth = schema.object({ a: node, m: schema.mapOf(schema.string(), extended) });
  expect(() =>
    withBoth.validate({
      a: entry,
      m: { k: { name: 'c', extra: 'e', children: [{ name: 'd' }] } },
    })
  ).toThrowErrorMatchingInlineSnapshot(
    `"[m.k.children.0.extra]: expected value of type [string] but got [undefined]"`
  );
});

test('handles references', () => {
  const type = schema.mapOf(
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

  expect(
    type.validate(new Map([['key', {}]]), { scenario: 'context', context_value: 'context#1' })
  ).toEqual(new Map([['key', { value: 'context#1', sibling: 'sibling#1' }]]));
  expect(
    type.validate(new Map([['key', {}]]), { scenario: 'sibling', context_value: 'context#1' })
  ).toEqual(new Map([['key', { value: 'sibling#1', sibling: 'sibling#1' }]]));
});
