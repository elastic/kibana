/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { JSONSchema7 } from 'json-schema';
import {
  buildFieldsZodShape,
  buildFieldsZodValidator,
  convertJsonSchemaToZod,
  resolveInputValues,
} from './build_fields_zod_validator';
import {
  dropInactiveBranchFields,
  getAllConditionalFields,
  getConditionalRules,
  matchesCondition,
  mergeSchemas,
  resolveConditionalDefaults,
  resolveConditionalSchema,
  validateAgainstSpec,
} from './conditional_inputs';
import { applyBranchInputDefaults, normalizeFieldsToJsonSchema } from './field_conversion';
import { FORM_INPUT_REQUIRED_MESSAGE, validateFormInputs } from './form_inputs';
import { JsonModelSchema } from '../schema/common/json_model_schema';

// A bug report asks for steps, a feature request asks for a use case.
const reportSchema = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['bug', 'feature'] },
    title: { type: 'string', maxLength: 20 },
  },
  required: ['kind'],
  allOf: [
    {
      if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
      then: { properties: { steps: { type: 'string' } }, required: ['steps'] },
      else: { properties: { use_case: { type: 'string' } } },
    },
  ],
} as const;

const validate = (schema: object, values: unknown) =>
  buildFieldsZodValidator(schema as never).safeParse(values);

describe('getConditionalRules', () => {
  it('reads the root `if` and the rules of the root `allOf`', () => {
    const rules = getConditionalRules({
      if: { required: ['a'] },
      then: { required: ['b'] },
      allOf: [{ if: { required: ['c'] }, else: { required: ['d'] } }, { required: ['e'] }],
    });
    expect(rules).toHaveLength(2);
    expect(rules[1].else).toEqual({ required: ['d'] });
  });

  it('returns no rules for a schema without them', () => {
    expect(getConditionalRules({ properties: { a: { type: 'string' } } })).toEqual([]);
    expect(getConditionalRules(undefined)).toEqual([]);
  });
});

describe('matchesCondition', () => {
  it('fails an `if` with only `required` when the field is missing', () => {
    // The page-only code matched this condition for any values.
    expect(matchesCondition({ required: ['email'] }, {})).toBe(false);
    expect(matchesCondition({ required: ['email'] }, { email: 'a@b.c' })).toBe(true);
  });

  it('matches `anyOf` as the spec says', () => {
    const condition: JSONSchema7 = {
      anyOf: [
        { properties: { kind: { const: 'bug' } }, required: ['kind'] },
        { properties: { urgent: { const: true } }, required: ['urgent'] },
      ],
    };
    expect(matchesCondition(condition, { kind: 'feature', urgent: true })).toBe(true);
    expect(matchesCondition(condition, { kind: 'feature' })).toBe(false);
  });

  it('matches `enum` and nested `properties`', () => {
    const condition: JSONSchema7 = {
      properties: {
        contact: {
          properties: { channel: { enum: ['email', 'sms'] } },
          required: ['channel'],
        },
      },
      required: ['contact'],
    };
    expect(matchesCondition(condition, { contact: { channel: 'sms' } })).toBe(true);
    expect(matchesCondition(condition, { contact: { channel: 'fax' } })).toBe(false);
    expect(matchesCondition(condition, { contact: {} })).toBe(false);
  });

  it('matches a property that is absent, as the spec says, when `if` does not require it', () => {
    expect(matchesCondition({ properties: { kind: { const: 'bug' } } }, {})).toBe(true);
  });

  it('resolves a `$ref` against the root definitions', () => {
    const root = { definitions: { Bug: { const: 'bug' } } };
    const condition: JSONSchema7 = {
      properties: { kind: { $ref: '#/definitions/Bug' } },
      required: ['kind'],
    };
    expect(matchesCondition(condition, { kind: 'bug' }, root)).toBe(true);
    expect(matchesCondition(condition, { kind: 'feature' }, root)).toBe(false);
  });

  it('takes a boolean condition as is', () => {
    expect(matchesCondition(true, {})).toBe(true);
    expect(matchesCondition(false, {})).toBe(false);
  });
});

describe('mergeSchemas', () => {
  it('merges nested object properties instead of replacing them', () => {
    const merged = mergeSchemas(
      {
        properties: {
          contact: {
            type: 'object',
            properties: { name: { type: 'string' } },
            required: ['name'],
          },
        },
      },
      {
        properties: {
          contact: { properties: { phone: { type: 'string' } }, required: ['phone'] },
        },
      }
    );
    expect(merged).toEqual({
      properties: {
        contact: {
          type: 'object',
          properties: { name: { type: 'string' }, phone: { type: 'string' } },
          required: ['name', 'phone'],
        },
      },
    });
  });

  it('joins `required` without duplicates', () => {
    expect(mergeSchemas({ required: ['a', 'b'] }, { required: ['b', 'c'] })).toEqual({
      required: ['a', 'b', 'c'],
    });
  });
});

describe('resolveConditionalSchema', () => {
  it('adds `then` when the values match, else `else`', () => {
    const bug = resolveConditionalSchema(reportSchema, { kind: 'bug' });
    expect(Object.keys(bug.properties)).toEqual(['kind', 'title', 'steps']);
    expect(bug.required).toEqual(['kind', 'steps']);
    expect(bug).not.toHaveProperty('allOf');

    const feature = resolveConditionalSchema(reportSchema, { kind: 'feature' });
    expect(Object.keys(feature.properties)).toEqual(['kind', 'title', 'use_case']);
    expect(feature.required).toEqual(['kind']);
  });

  it('applies every rule of the `allOf`, and the root `if`', () => {
    const resolved = resolveConditionalSchema(
      {
        properties: { a: { type: 'boolean' }, b: { type: 'boolean' } },
        if: { properties: { a: { const: true } }, required: ['a'] },
        then: { properties: { a_details: { type: 'string' } } },
        allOf: [
          {
            if: { properties: { b: { const: true } }, required: ['b'] },
            then: { properties: { b_details: { type: 'string' } } },
          },
        ],
      },
      { a: true, b: true }
    );
    expect(Object.keys(resolved.properties ?? {})).toEqual(['a', 'b', 'a_details', 'b_details']);
  });

  it('lets a rule follow the default of a root field', () => {
    const schema: { required?: string[] } & Record<string, unknown> = {
      properties: { kind: { type: 'string', enum: ['bug', 'feature'], default: 'bug' } },
      if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
      then: { properties: { steps: { type: 'string' } }, required: ['steps'] },
    };
    expect(resolveConditionalSchema(schema, {}).required).toEqual(['steps']);
  });

  it('returns a schema without rules as is', () => {
    const schema = { properties: { a: { type: 'string' } } };
    expect(resolveConditionalSchema(schema, {})).toBe(schema);
  });
});

describe('getAllConditionalFields', () => {
  it('lists the fields of every branch, and requires only the root ones', () => {
    const all = getAllConditionalFields(reportSchema);
    expect(Object.keys(all.properties)).toEqual(['kind', 'title', 'steps', 'use_case']);
    expect(all.required).toEqual(['kind']);
    expect(all).not.toHaveProperty('allOf');
  });
});

describe('validateAgainstSpec', () => {
  it('reports a missing required field at the field path', () => {
    expect(validateAgainstSpec(reportSchema, { kind: 'bug' })).toEqual([
      { path: ['steps'], message: 'Required' },
    ]);
  });

  it('applies a root keyword and a branch keyword together', () => {
    const schema = {
      properties: { kind: { type: 'string' }, note: { type: 'string', maxLength: 10 } },
      if: { properties: { kind: { const: 'short' } }, required: ['kind'] },
      then: { properties: { note: { minLength: 5 } } },
    };
    expect(validateAgainstSpec(schema, { kind: 'short', note: 'abc' })).toEqual([
      { path: ['note'], message: expect.stringContaining('too short') },
    ]);
    expect(validateAgainstSpec(schema, { kind: 'short', note: 'abcdefghijkl' })).toEqual([
      { path: ['note'], message: expect.stringContaining('too long') },
    ]);
  });
});

describe('buildFieldsZodValidator with rules', () => {
  it('requires the fields of the active branch', () => {
    const result = validate(reportSchema, { kind: 'bug' });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map(({ path }) => path)).toEqual([['steps']]);
  });

  it('passes the values of the active branch, and drops the inactive ones', () => {
    const result = validate(reportSchema, {
      kind: 'feature',
      use_case: 'export',
      steps: 'not asked for a feature',
    });
    expect(result).toEqual({ success: true, data: { kind: 'feature', use_case: 'export' } });
  });

  it('keeps the Zod messages of the root fields', () => {
    const result = validate(reportSchema, { kind: 'bug', steps: 'x', title: 'a'.repeat(21) });
    expect(result.error?.issues).toEqual([
      expect.objectContaining({ path: ['title'], code: 'too_big' }),
    ]);
  });

  it('requires a nested field that a branch adds to a root object', () => {
    const schema = {
      properties: {
        notify: { type: 'boolean' },
        contact: { type: 'object', properties: { name: { type: 'string' } } },
      },
      if: { properties: { notify: { const: true } }, required: ['notify'] },
      then: {
        properties: { contact: { properties: { email: { type: 'string' } }, required: ['email'] } },
        required: ['contact'],
      },
    };
    expect(validate(schema, { notify: false }).success).toBe(true);
    const result = validate(schema, { notify: true, contact: { name: 'Ann' } });
    expect(result.error?.issues.map(({ path }) => path)).toEqual([['contact', 'email']]);
    expect(validate(schema, { notify: true, contact: { name: 'Ann', email: 'a@b.c' } })).toEqual({
      success: true,
      data: { notify: true, contact: { name: 'Ann', email: 'a@b.c' } },
    });
  });

  it('fills the default of a branch field', () => {
    const schema = {
      properties: { kind: { type: 'string' } },
      if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
      then: { properties: { severity: { type: 'string', default: 'low' } } },
    };
    expect(validate(schema, { kind: 'bug' })).toEqual({
      success: true,
      data: { kind: 'bug', severity: 'low' },
    });
    expect(validate(schema, { kind: 'idea' })).toEqual({ success: true, data: { kind: 'idea' } });
  });
});

describe('convertJsonSchemaToZod with rules', () => {
  it('applies the rules of a root schema, as the resume form needs', () => {
    const schema = convertJsonSchemaToZod(reportSchema as unknown as JSONSchema7);
    expect(schema.safeParse({ kind: 'bug' }).success).toBe(false);
    expect(schema.safeParse({ kind: 'bug', steps: 'open it' }).success).toBe(true);
  });
});

describe('buildFieldsZodShape', () => {
  it('types the fields of every branch as optional', () => {
    const shape = buildFieldsZodShape(reportSchema as never);
    expect(shape.safeParse({ kind: 'bug' }).success).toBe(true);
    expect(shape.safeParse({ kind: 'bug', steps: 1 }).success).toBe(false);
  });
});

describe('validateFormInputs with rules', () => {
  it('reports a missing branch field as required', () => {
    expect(validateFormInputs(reportSchema as never, { kind: 'bug' })).toEqual({
      success: false,
      issues: [{ path: ['steps'], message: 'This field is required' }],
    });
  });

  it('keeps the branch fields that apply', () => {
    expect(validateFormInputs(reportSchema as never, { kind: 'bug', steps: '1. open' })).toEqual({
      success: true,
      data: { kind: 'bug', steps: '1. open' },
    });
  });
});

describe('JsonModelSchema with rules', () => {
  it('keeps `if`/`then`/`else` and the root `allOf`', () => {
    const parsed = JsonModelSchema.parse(reportSchema);
    expect(parsed.allOf).toHaveLength(1);
    expect(
      JsonModelSchema.parse({ ...reportSchema, allOf: undefined, ...reportSchema.allOf[0] })
    ).toMatchObject({ if: reportSchema.allOf[0].if, then: reportSchema.allOf[0].then });
  });

  it('accepts a branch that requires its own field or a root field', () => {
    expect(
      JsonModelSchema.safeParse({
        properties: { a: { type: 'string' } },
        if: { required: ['a'] },
        then: { properties: { b: { type: 'string' } }, required: ['a', 'b'] },
      }).success
    ).toBe(true);
  });

  it('accepts a rule that requires a field another rule adds', () => {
    expect(
      JsonModelSchema.safeParse({
        properties: { kind: { type: 'string' }, urgent: { type: 'boolean' } },
        allOf: [
          {
            if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
            then: { properties: { email: { type: 'string' } } },
          },
          {
            if: { properties: { urgent: { const: true } }, required: ['urgent'] },
            then: { required: ['email'] },
          },
        ],
      }).success
    ).toBe(true);
  });

  it('accepts a root `required` key of a map when a branch declares fields', () => {
    expect(
      JsonModelSchema.safeParse({
        additionalProperties: { type: 'string' },
        required: ['token'],
        if: { required: ['token'] },
        then: { properties: { note: { type: 'string' } } },
      }).success
    ).toBe(true);
  });

  it('accepts a `required` list when no block declares fields', () => {
    expect(JsonModelSchema.safeParse({ type: 'object', required: ['name'] }).success).toBe(true);
  });

  it('rejects an undeclared `required` key when only branches declare fields', () => {
    const branchOnly = {
      if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
      then: { properties: { kind: { type: 'string' } } },
    };
    expect(JsonModelSchema.safeParse({ ...branchOnly, else: { required: ['typo'] } }).success).toBe(
      false
    );
    expect(JsonModelSchema.safeParse({ ...branchOnly, required: ['typo'] }).success).toBe(false);
  });

  it('rejects a branch that requires an undeclared field', () => {
    const result = JsonModelSchema.safeParse({
      properties: { a: { type: 'string' } },
      if: { required: ['a'] },
      then: { required: ['missing'] },
    });
    expect(result.error?.issues[0].message).toBe('required fields must exist in properties');
  });

  it('rejects a `then` without an `if`', () => {
    const result = JsonModelSchema.safeParse({
      properties: { a: { type: 'string' } },
      then: { properties: { b: { type: 'string' } } },
    });
    expect(result.success).toBe(false);
  });

  it('rejects an `allOf` item without an `if`', () => {
    const result = JsonModelSchema.safeParse({
      properties: { a: { type: 'string' } },
      allOf: [{ then: { properties: { b: { type: 'string' } } } }],
    });
    expect(result.success).toBe(false);
  });
});

describe('review findings', () => {
  const deepFreeze = <T>(value: T): T => {
    if (typeof value === 'object' && value !== null) {
      Object.values(value).forEach(deepFreeze);
      Object.freeze(value);
    }
    return value;
  };

  it('validates a deeply frozen schema, as a Redux store holds it', () => {
    const frozen = deepFreeze(structuredClone(reportSchema));
    expect(validate(frozen, { kind: 'bug', steps: 'open' }).success).toBe(true);
    expect(validate(frozen, { kind: 'bug' }).success).toBe(false);
  });

  it('keeps a schema whose fields all come from branches', () => {
    const schema = {
      if: {},
      then: { properties: { steps: { type: 'string' } }, required: ['steps'] },
    };
    expect(normalizeFieldsToJsonSchema(schema)).toBe(schema);
    expect(validate(schema, {}).success).toBe(false);
    expect(validate(schema, { steps: 'open' }).success).toBe(true);
  });

  it('rejects a value that matches more than one `oneOf` option', () => {
    const schema = {
      properties: { kind: { type: 'string' } },
      if: { properties: { kind: { const: 'n' } }, required: ['kind'] },
      then: { properties: { value: { oneOf: [{ type: 'number' }, { type: 'integer' }] } } },
    };
    expect(validateFormInputs(schema as never, { kind: 'n', value: 1 }).success).toBe(false);
    expect(validateFormInputs(schema as never, { kind: 'n', value: 1.5 }).success).toBe(true);
  });

  it('keeps the formats of a definition that an `if` points to', () => {
    const schema = {
      definitions: { Email: { type: 'string', format: 'email' } },
      properties: { value: { type: 'string' } },
      if: { properties: { value: { $ref: '#/definitions/Email' } }, required: ['value'] },
      then: { properties: { steps: { type: 'string' } }, required: ['steps'] },
    };
    expect(validate(schema, { value: 'bad' })).toEqual({ success: true, data: { value: 'bad' } });
    expect(validate(schema, { value: 'a@b.co' }).success).toBe(false);
  });

  it('keeps a literal `format` key in a `const` value', () => {
    const schema = {
      properties: { kind: { type: 'string' }, meta: { type: 'object', properties: {} } },
      if: { properties: { kind: { const: 'x' } }, required: ['kind'] },
      then: { properties: { meta: { const: { format: 'email' } } } },
    };
    expect(validateAgainstSpec(schema, { kind: 'x', meta: { format: 'email' } })).toEqual([]);
  });

  it('picks the branch again when a nested default fills the checked field', () => {
    const schema = {
      properties: {
        config: {
          type: 'object',
          properties: { kind: { type: 'string', default: 'bug' } },
        },
      },
      if: {
        properties: { config: { properties: { kind: { const: 'bug' } }, required: ['kind'] } },
        required: ['config'],
      },
      then: { properties: { steps: { type: 'string' } }, required: ['steps'] },
    };
    expect(validate(schema, { config: {}, steps: 'open' })).toEqual({
      success: true,
      data: { config: { kind: 'bug' }, steps: 'open' },
    });
    expect(validate(schema, { config: {} }).success).toBe(false);
  });

  it('types a branch-only field with a different schema per branch as a union', () => {
    const schema = {
      properties: { kind: { type: 'string' } },
      if: { properties: { kind: { const: 'a' } }, required: ['kind'] },
      then: { properties: { value: { type: 'string' } } },
      else: { properties: { value: { type: 'number' } } },
    };
    expect((getAllConditionalFields(schema).properties as Record<string, unknown>).value).toEqual({
      anyOf: [{ type: 'string' }, { type: 'number' }],
    });
    const shape = buildFieldsZodShape(schema as never);
    expect(shape.safeParse({ value: 'x' }).success).toBe(true);
    expect(shape.safeParse({ value: 42 }).success).toBe(true);
  });

  it('parses a branch that refines a root field with only a constraint', () => {
    const result = JsonModelSchema.safeParse({
      properties: { kind: { type: 'string' }, note: { type: 'string' } },
      if: { properties: { kind: { const: 'short' } }, required: ['kind'] },
      then: { properties: { note: { minLength: 5 } } },
    });
    expect(result.success).toBe(true);
  });
});

describe('second review findings', () => {
  // The default of `config.kind` picks the `then` branch, which the submitted values alone do not.
  const nestedDefaultSchema = {
    properties: {
      config: { type: 'object', properties: { kind: { type: 'string', default: 'bug' } } },
    },
    required: ['config'],
    if: {
      properties: { config: { properties: { kind: { const: 'bug' } }, required: ['kind'] } },
    },
    then: {
      properties: { tags: { type: 'array', items: { type: 'string' }, default: [] } },
      required: ['tags'],
    },
    else: { properties: { use_case: { type: 'string' } }, required: ['use_case'] },
  };

  it('picks the branch again when the first pick fails on its own required field', () => {
    expect(validate(nestedDefaultSchema, { config: {}, tags: ['ui'] })).toEqual({
      success: true,
      data: { config: { kind: 'bug' }, tags: ['ui'] },
    });
  });

  it('accepts a branch field when the root sets `additionalProperties: false`', () => {
    const schema = { ...reportSchema, additionalProperties: false };
    expect(validate(schema, { kind: 'bug', steps: 'open' }).success).toBe(true);
    expect(validate(schema, { kind: 'bug' }).success).toBe(false);
    expect(validate(schema, { kind: 'feature', steps: 'open' }).success).toBe(false);
  });

  it('checks a branch field against a typed root `additionalProperties` only as declared', () => {
    const schema = { ...reportSchema, additionalProperties: { type: 'number' } };
    expect(validate(schema, { kind: 'bug', steps: 'open' }).success).toBe(true);
    expect(validate(schema, { kind: 'feature', extra: 'text' }).success).toBe(false);
  });

  it('checks an empty required list against the branch that the parsed values pick', () => {
    const result = validateFormInputs(nestedDefaultSchema as never, { config: {} });
    expect(result).toEqual({
      success: false,
      issues: [{ path: ['tags'], message: FORM_INPUT_REQUIRED_MESSAGE }],
    });
  });

  it('keeps branch constraints and nested required fields out of the root fields', () => {
    const fields = getAllConditionalFields({
      properties: {
        kind: { type: 'string' },
        note: { type: 'string' },
        config: { type: 'object', properties: { a: { type: 'string' } } },
      },
      if: { properties: { kind: { const: 'short' } }, required: ['kind'] },
      then: {
        properties: {
          note: { minLength: 5 },
          config: { properties: { b: { type: 'string' } }, required: ['b'] },
        },
      },
    }).properties as Record<string, unknown>;
    expect(fields.note).toEqual({ type: 'string' });
    expect(fields.config).toEqual({
      type: 'object',
      properties: { a: { type: 'string' }, b: { type: 'string' } },
    });
  });
});

describe('third review findings', () => {
  // `config.value` is a string for a bug and a number otherwise.
  const twoTypesSchema = {
    properties: { kind: { type: 'string' }, config: { type: 'object' } },
    if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
    then: { properties: { config: { properties: { value: { type: 'string' } } } } },
    else: { properties: { config: { properties: { value: { type: 'number' } } } } },
  };

  it('types a nested field that branches declare differently as any of them', () => {
    expect(getAllConditionalFields(twoTypesSchema).properties.config).toEqual({
      type: 'object',
      properties: { value: { anyOf: [{ type: 'string' }, { type: 'number' }] } },
    });
    expect(
      buildFieldsZodShape(twoTypesSchema as never).safeParse({ config: { value: 1 } }).success
    ).toBe(true);
  });

  it('accepts a branch field inside a root object that sets `additionalProperties: false`', () => {
    const schema = {
      properties: {
        kind: { type: 'string' },
        contact: { type: 'object', properties: {}, additionalProperties: false },
      },
      if: { properties: { kind: { const: 'email' } }, required: ['kind'] },
      then: { properties: { contact: { properties: { email: { type: 'string' } } } } },
    };
    expect(validateAgainstSpec(schema, { kind: 'email', contact: { email: 'a@b.co' } })).toEqual(
      []
    );
    expect(validate(schema, { kind: 'phone', contact: { email: 'a@b.co' } }).success).toBe(false);
  });

  it('reports a `$ref` that does not resolve as an issue', () => {
    const schema = {
      properties: { kind: { type: 'string' }, contact: { $ref: '#/definitions/Missing' } },
      if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
      then: { properties: { steps: { type: 'string' } } },
    };
    expect(validateAgainstSpec(schema, { kind: 'bug', contact: {} })).toEqual([
      { path: [], message: expect.stringContaining('Missing') },
    ]);
  });

  it('keeps the stricter limit when two schemas set one', () => {
    expect(mergeSchemas({ maxLength: 3, minimum: 1 }, { maxLength: 10, minimum: 5 })).toEqual({
      maxLength: 3,
      minimum: 5,
    });
  });

  it('checks a branch format on a `$ref` field', () => {
    const schema = {
      definitions: { Text: { type: 'string' } },
      properties: { kind: { type: 'string' }, contact: { $ref: '#/definitions/Text' } },
      if: { properties: { kind: { const: 'email' } }, required: ['kind'] },
      then: { properties: { contact: { format: 'email' } } },
    };
    expect(validate(schema, { kind: 'email', contact: 'not an email' }).success).toBe(false);
    expect(validate(schema, { kind: 'email', contact: 'a@b.co' }).success).toBe(true);
  });

  it('drops the nested values that only an inactive branch declares', () => {
    const schema = {
      properties: {
        kind: { type: 'string' },
        details: { type: 'object', properties: { summary: { type: 'string' } } },
      },
      if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
      then: { properties: { details: { properties: { stack_trace: { type: 'string' } } } } },
    };
    const values = { kind: 'idea', details: { summary: 's', stack_trace: 't' }, extra: 1 };
    expect(
      dropInactiveBranchFields(schema, resolveConditionalSchema(schema, values), values)
    ).toEqual({
      kind: 'idea',
      details: { summary: 's' },
      extra: 1,
    });
  });

  it('gives the values a run gets, with the defaults inside list items', () => {
    const schema = {
      properties: { kind: { type: 'string' } },
      if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
      then: {
        properties: {
          attempts: {
            type: 'array',
            items: { type: 'object', properties: { retries: { type: 'number', default: 3 } } },
          },
        },
      },
      else: { properties: { use_case: { type: 'string' } } },
    };
    expect(
      resolveInputValues(schema as never, { kind: 'bug', attempts: [{}], use_case: 'u' })
    ).toEqual({
      success: true,
      values: { kind: 'bug', attempts: [{ retries: 3 }] },
    });
  });
});

describe('fourth review findings', () => {
  const kindIs = (kind: string) => ({ properties: { kind: { const: kind } }, required: ['kind'] });

  it('keeps the fields of a `$ref` field that a branch extends', () => {
    const schema = {
      definitions: {
        Contact: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
      },
      properties: { kind: { type: 'string' }, contact: { $ref: '#/definitions/Contact' } },
      if: kindIs('bug'),
      then: { properties: { contact: { properties: { email: { type: 'string' } } } } },
    };
    expect(resolveInputValues(schema as never, { kind: 'bug', contact: { name: 'n' } })).toEqual({
      success: true,
      values: { kind: 'bug', contact: { name: 'n' } },
    });
  });

  it('keeps the `$ref` field values while the branch that refines them is inactive', () => {
    const schema = {
      definitions: { Contact: { type: 'object', properties: { name: { type: 'string' } } } },
      properties: { kind: { type: 'string' }, contact: { $ref: '#/definitions/Contact' } },
      if: kindIs('bug'),
      then: { properties: { contact: { properties: { name: { minLength: 3 } } } } },
    };
    expect(resolveInputValues(schema as never, { kind: 'idea', contact: { name: 'n' } })).toEqual({
      success: true,
      values: { kind: 'idea', contact: { name: 'n' } },
    });
  });

  it('keeps a key that `additionalProperties` allows while its branch is inactive', () => {
    const schema = {
      properties: {
        kind: { type: 'string' },
        headers: { type: 'object', additionalProperties: { type: 'string' } },
      },
      if: kindIs('bug'),
      then: { properties: { headers: { properties: { 'x-bug': { type: 'string' } } } } },
    };
    const inputs = { kind: 'idea', headers: { 'x-bug': '1' } };
    expect(resolveInputValues(schema as never, inputs)).toEqual({ success: true, values: inputs });
  });

  it('keeps the nested values of a key that `additionalProperties` allows', () => {
    const schema = {
      properties: {
        kind: { type: 'string' },
        headers: {
          type: 'object',
          additionalProperties: { type: 'object', properties: { value: { type: 'string' } } },
        },
      },
      if: kindIs('bug'),
      then: {
        properties: {
          headers: { properties: { 'x-bug': { properties: { value: { type: 'string' } } } } },
        },
      },
    };
    const inputs = { kind: 'idea', headers: { 'x-bug': { value: '1' } } };
    expect(resolveInputValues(schema as never, inputs)).toEqual({ success: true, values: inputs });
  });

  it('keeps an empty-array default that a `$ref` gives', () => {
    const schema = {
      definitions: { Tags: { type: 'array', items: { type: 'string' }, default: [] } },
      properties: { tags: { $ref: '#/definitions/Tags' } },
      if: { required: ['tags'] },
      then: { properties: { reason: { type: 'string' } } },
      else: { properties: { comment: { type: 'string' } } },
    };
    expect(
      resolveConditionalDefaults(schema, (resolved) =>
        applyBranchInputDefaults({ reason: 'r' }, resolved as never)
      ).values
    ).toEqual({ reason: 'r', tags: [] });
  });

  it('keeps an empty-array default that a branch sets next to a `$ref`', () => {
    const schema = {
      definitions: { Tags: { type: 'array', items: { type: 'string' } } },
      properties: { kind: { type: 'string' }, tags: { $ref: '#/definitions/Tags' } },
      allOf: [
        { if: kindIs('bug'), then: { properties: { tags: { default: [] } } } },
        { if: { required: ['tags'] }, then: { required: ['reason'] } },
      ],
    };
    expect(
      resolveConditionalDefaults(schema, (resolved) =>
        applyBranchInputDefaults({ kind: 'bug' }, resolved as never)
      ).values
    ).toEqual({ kind: 'bug', tags: [] });
  });

  it('accepts an omitted required array, as a schema without rules does', () => {
    const schema = {
      properties: { kind: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } } },
      required: ['tags'],
      if: kindIs('bug'),
      then: { properties: { steps: { type: 'string' } } },
    };
    expect(resolveInputValues(schema as never, { kind: 'idea' })).toEqual({
      success: true,
      values: { kind: 'idea', tags: [] },
    });
  });

  it('merges the object `items` of a branch into the root items', () => {
    expect(
      mergeSchemas(
        { items: { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] } },
        { items: { properties: { b: { type: 'string' } }, required: ['b'] } }
      )
    ).toEqual({
      items: {
        type: 'object',
        properties: { a: { type: 'string' }, b: { type: 'string' } },
        required: ['a', 'b'],
      },
    });
  });

  it('renders the undeclared keys of an array item', () => {
    const schema = {
      properties: {
        attempts: {
          type: 'array',
          items: { type: 'object', properties: { retries: { type: 'number', default: 3 } } },
        },
      },
    };
    const render = (value: unknown) => (value === '${{ x }}' ? 'rendered' : value);
    expect(
      resolveInputValues(schema as never, { attempts: [{ note: '${{ x }}' }] }, render)
    ).toEqual({ success: true, values: { attempts: [{ note: 'rendered', retries: 3 }] } });
  });

  it('picks the branch from the submitted values, before an omitted array gets `[]`', () => {
    const schema = {
      properties: { tags: { type: 'array', items: { type: 'string' } } },
      if: { required: ['tags'] },
      then: { properties: { reason: { type: 'string' } } },
      else: { properties: { comment: { type: 'string' } } },
    };
    expect(resolveInputValues(schema as never, { comment: 'c' })).toEqual({
      success: true,
      values: { comment: 'c', tags: [] },
    });
  });
});
