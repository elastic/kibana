/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  coerceConstantValue,
  constantsToYamlRecord,
  createEmptyConstant,
  createEmptyOutput,
  type OutputField,
  outputsToJsonSchema,
  parseConstsToFields,
  parseOutputsToFields,
  writeRootYamlMapping,
} from './workflow_settings_fields_model';

const editableOutputs = (outputs: unknown): OutputField[] => {
  const fields = parseOutputsToFields(outputs);
  if (fields === 'unsupported') throw new Error('expected editable outputs');
  return fields;
};

describe('workflow_settings_fields_model', () => {
  it('round-trips consts map preserving order and types', () => {
    const fields = parseConstsToFields({
      region: 'us-east-1',
      retries: 3,
      dry_run: true,
    });
    expect(fields.map((f) => f.name)).toEqual(['region', 'retries', 'dry_run']);
    expect(fields[1].type).toBe('number');
    expect(constantsToYamlRecord(fields)).toEqual({
      region: 'us-east-1',
      retries: 3,
      dry_run: true,
    });
  });

  it('keeps names found on Object.prototype as own keys, including __proto__', () => {
    const names = ['constructor', 'toString', '__proto__'];
    const record = constantsToYamlRecord(
      names.map((name) => createEmptyConstant({ name, type: 'string', value: 'v' }))
    );

    expect(record).toBeDefined();
    expect(Object.getPrototypeOf(record)).toBe(Object.prototype);
    expect(Object.keys(record ?? {})).toEqual(names);
    names.forEach((name) => {
      expect(Object.getOwnPropertyDescriptor(record, name)?.value).toBe('v');
    });
  });

  it('round-trips consts named constructor and toString', () => {
    const fields = parseConstsToFields({ constructor: 1, toString: 'x' });
    expect(fields.map((f) => f.name)).toEqual(['constructor', 'toString']);
    expect(constantsToYamlRecord(fields)).toEqual({ constructor: 1, toString: 'x' });
  });

  it('keeps outputs named constructor, toString and __proto__ as own properties', () => {
    const names = ['constructor', 'toString', '__proto__'];
    const schema = outputsToJsonSchema(names.map((name) => createEmptyOutput({ name })));

    expect(Object.keys(schema?.properties ?? {})).toEqual(names);
    expect(Object.getPrototypeOf(schema?.properties)).toBe(Object.prototype);
  });

  describe('outputs keep what the builder cannot show as a plain field', () => {
    it('keeps required and the allowed values through an edit of another output', () => {
      const fields = parseOutputsToFields({
        type: 'object',
        properties: {
          status: { type: 'string', enum: ['ok', 'failed'], description: 's' },
          count: { type: 'number', examples: [1, 2] },
          note: { type: 'string' },
        },
        required: ['status'],
      });
      if (fields === 'unsupported') throw new Error('expected editable outputs');

      const edited = fields.map((f) => (f.name === 'note' ? { ...f, description: 'edited' } : f));

      expect(outputsToJsonSchema(edited)).toEqual({
        type: 'object',
        properties: {
          status: { type: 'string', description: 's', enum: ['ok', 'failed'] },
          count: { type: 'number', examples: [1, 2] },
          note: { type: 'string', description: 'edited' },
        },
        required: ['status'],
      });
    });

    it('reads required from a legacy list of outputs', () => {
      const fields = parseOutputsToFields([{ name: 'a', type: 'string', required: true }]);
      if (fields === 'unsupported') throw new Error('expected editable outputs');

      expect(fields[0].required).toBe(true);
      expect(outputsToJsonSchema(fields)?.required).toEqual(['a']);
    });

    it.each([
      ['$ref', { properties: { v: { $ref: '#/x' } } }],
      ['a pattern', { properties: { v: { type: 'string', pattern: 'a' } } }],
      ['format date-time', { properties: { v: { type: 'string', format: 'date-time' } } }],
    ])('is unsupported, not empty, for outputs with %s', (_label, outputs) => {
      expect(parseOutputsToFields(outputs)).toBe('unsupported');
    });

    it('is empty for no outputs', () => {
      expect(parseOutputsToFields(undefined)).toEqual([]);
    });
  });

  it('rejects template expressions in constant values', () => {
    expect(coerceConstantValue('string', '{{ consts.x }}')).toEqual({
      ok: false,
      error: 'expression',
    });
  });

  it.each(['number', 'object', 'array'] as const)(
    'does not take an empty text for a %s, which would invent a 0, {} or []',
    (type) => {
      expect(coerceConstantValue(type, '')).toEqual({ ok: false, error: 'json' });
      expect(coerceConstantValue(type, '   ')).toEqual({ ok: false, error: 'json' });
    }
  );

  describe('constantsToYamlRecord with the consts already in the YAML', () => {
    it('keeps the YAML value of a constant whose type was changed until the text fits the new type', () => {
      const existing = { region: 'us-east-1', limit: 5 };
      const fields = [
        createEmptyConstant({ name: 'region', type: 'number', value: '' }),
        createEmptyConstant({ name: 'limit', type: 'object', value: '' }),
      ];

      expect(constantsToYamlRecord(fields, existing)).toEqual(existing);
    });

    it('keeps the YAML value of a row whose draft is not valid yet, and leaves out a new such row', () => {
      const existing = { keep: 'a', obj: { x: 1 } };
      const fields = [
        createEmptyConstant({ name: 'keep', type: 'string', value: 'a' }),
        createEmptyConstant({ name: 'obj', type: 'object', value: '{"x":' }),
        createEmptyConstant({ name: 'fresh', type: 'object', value: '{' }),
      ];

      expect(constantsToYamlRecord(fields, existing)).toEqual({ keep: 'a', obj: { x: 1 } });
    });

    it('keeps rows nobody edited as they are, even a hand-written expression or a null', () => {
      const existing = { greeting: '{{ inputs.name }}', empty: null, limit: 1 };
      const fields = parseConstsToFields(existing).map((field) =>
        field.name === 'limit' ? { ...field, value: '2' } : field
      );

      expect(constantsToYamlRecord(fields, existing)).toEqual({
        greeting: '{{ inputs.name }}',
        empty: null,
        limit: 2,
      });
    });
  });

  it('serializes an output fallback as the JSON Schema default and nothing the engine does not know', () => {
    const fields = editableOutputs([{ name: 'summary', type: 'string', default: 'n/a' }]);
    expect(fields[0].fallback).toBe('n/a');

    const schema = outputsToJsonSchema(fields);

    expect(schema?.properties?.summary).toEqual({ type: 'string', default: 'n/a' });
  });

  it('ignores an unsupported `value` on a legacy output instead of carrying it along', () => {
    const fields = editableOutputs([
      { name: 'summary', type: 'string', value: '{{ steps.log.output }}' },
    ]);

    expect(fields[0]).not.toHaveProperty('value');
    expect(JSON.stringify(outputsToJsonSchema(fields))).not.toContain('steps.log.output');
  });

  it('round-trips JSON Schema outputs without adding custom keys', () => {
    const outputs = { properties: { total: { type: 'number', description: 'Sum' } } };

    const schema = outputsToJsonSchema(editableOutputs(outputs));

    expect(schema?.properties?.total).toMatchObject({ type: 'number', description: 'Sum' });
    expect(Object.keys(schema?.properties?.total ?? {}).some((key) => key.startsWith('x-'))).toBe(
      false
    );
  });

  describe('writeRootYamlMapping', () => {
    const TWO_SPACES = 'name: demo\ntriggers:\n  - type: manual\nsteps: []\n';
    const FOUR_SPACES = 'name: demo\ntriggers:\n    - type: manual\nsteps: []\n';

    it('adds the mapping at the document root', () => {
      const next = writeRootYamlMapping(TWO_SPACES, 'consts', { limit: 5 });

      expect(next).toContain('consts:\n  limit: 5');
      expect(next).toContain('name: demo');
    });

    it('removes the mapping when the value is undefined', () => {
      const withConsts = writeRootYamlMapping(TWO_SPACES, 'consts', { limit: 5 });

      expect(writeRootYamlMapping(withConsts, 'consts', undefined)).toBe(TWO_SPACES);
    });

    it('keeps the comments and the untouched entries of an existing mapping', () => {
      const yaml = 'name: demo\nconsts:\n  # why a\n  a: 1\n  b: 2\n  c: 3\nsteps: []\n';

      const next = writeRootYamlMapping(yaml, 'consts', { a: 1, b: 20 });

      expect(next).toBe('name: demo\nconsts:\n  # why a\n  a: 1\n  b: 20\nsteps: []\n');
    });

    it('keeps a four-space document at four spaces', () => {
      const next = writeRootYamlMapping(FOUR_SPACES, 'consts', { limit: 5 });

      expect(next).toContain('consts:\n    limit: 5');
      expect(next).toContain('triggers:\n    - type: manual');
    });
  });
});
