/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JsonModelSchemaType } from '@kbn/workflows/spec/schema/common/json_model_schema';
import {
  buildExternalResumeFormFieldsHtml,
  parseExternalResumeFormBody,
  validateExternalResumeInput,
} from './external_resume_form_fields';

const ARRAY_ENUM_SCHEMA: JsonModelSchemaType = {
  type: 'object',
  properties: {
    tactics: {
      type: 'array',
      title: 'Tactics',
      items: {
        type: 'string',
        enum: ['initial_access', 'execution', 'persistence'],
      },
    },
  },
  required: ['tactics'],
};

describe('external_resume_form_fields', () => {
  describe('XSS hardening', () => {
    it('escapes malicious strings in schema-derived field markup', () => {
      const xssPayload = '<script>alert(1)</script>';
      const html = buildExternalResumeFormFieldsHtml({
        type: 'object',
        properties: {
          '<img src=x onerror=alert(1)>': {
            type: 'string',
            title: xssPayload,
            description: xssPayload,
            enum: [xssPayload],
          },
        },
        required: ['<img src=x onerror=alert(1)>'],
      });

      expect(html).not.toContain('<script>');
      expect(html).not.toMatch(/<img[^>]*onerror=/);
      expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
      expect(html).toContain('id="&lt;img src=x onerror=alert(1)&gt;"');
    });
  });

  describe('defaults', () => {
    const schema = {
      type: 'object' as const,
      properties: { notify: { type: 'boolean' as const, default: true } },
    };

    it('checks a box whose default is true on the first render', () => {
      expect(buildExternalResumeFormFieldsHtml(schema)).toContain(' checked');
    });

    it('keeps a box the visitor left unchecked when the form is shown again', () => {
      expect(buildExternalResumeFormFieldsHtml(schema, {})).not.toContain(' checked');
    });

    it('leaves a text field empty, so a visitor who clears it still gets the default', () => {
      const html = buildExternalResumeFormFieldsHtml({
        type: 'object',
        properties: { note: { type: 'string', default: 'pending' } },
      });
      expect(html).not.toContain('value="pending"');
    });
  });

  describe('array-of-enum fields', () => {
    it('renders a multi-select for array items with enum', () => {
      const html = buildExternalResumeFormFieldsHtml(ARRAY_ENUM_SCHEMA);

      expect(html).toContain('<select id="tactics" name="tactics" multiple required>');
      expect(html).toContain('<option value="initial_access">initial_access</option>');
      expect(html).not.toContain('<input type="text" id="tactics"');
    });

    it('parses and validates multiple selected enum values', () => {
      const parsed = parseExternalResumeFormBody(
        { tactics: ['initial_access', 'execution'] },
        ARRAY_ENUM_SCHEMA
      );
      const validated = validateExternalResumeInput(parsed, ARRAY_ENUM_SCHEMA);

      expect(validated).toEqual({ tactics: ['initial_access', 'execution'] });
    });

    it('parses a single selected enum value as a one-element array', () => {
      const parsed = parseExternalResumeFormBody({ tactics: 'persistence' }, ARRAY_ENUM_SCHEMA);
      const validated = validateExternalResumeInput(parsed, ARRAY_ENUM_SCHEMA);

      expect(validated).toEqual({ tactics: ['persistence'] });
    });

    it('keeps numeric enum values as numbers', () => {
      const schema = {
        type: 'object',
        properties: { levels: { type: 'array', items: { type: 'number', enum: [1, 2, 3] } } },
      } as JsonModelSchemaType;
      const parsed = parseExternalResumeFormBody({ levels: ['1', '3'] }, schema);

      expect(validateExternalResumeInput(parsed, schema)).toEqual({ levels: [1, 3] });
    });
  });

  describe('password fields', () => {
    it('masks a string whose format is password', () => {
      const html = buildExternalResumeFormFieldsHtml({
        type: 'object',
        properties: { secret: { type: 'string', format: 'password', title: 'Secret' } },
      } as JsonModelSchemaType);

      expect(html).toContain('<input type="password" id="secret" name="secret"');
      expect(html).not.toContain('type="text"');
    });

    it('never writes the submitted or default password back into the page', () => {
      const html = buildExternalResumeFormFieldsHtml(
        {
          type: 'object',
          properties: { secret: { type: 'string', format: 'password', default: 'fallback' } },
        } as JsonModelSchemaType,
        { secret: 'hunter2' }
      );

      expect(html).toContain('autocomplete="new-password"');
      expect(html).not.toContain('hunter2');
      expect(html).not.toContain('fallback');
    });

    it('masks a password field that also declares enum values', () => {
      const html = buildExternalResumeFormFieldsHtml({
        type: 'object',
        properties: { pin: { type: 'string', format: 'password', enum: ['1234', '5678'] } },
      } as JsonModelSchemaType);

      expect(html).toContain('<input type="password" id="pin" name="pin"');
      expect(html).not.toContain('<select');
    });
  });

  describe('number fields', () => {
    it('accepts fractions for number fields and keeps whole steps for integer fields', () => {
      const html = buildExternalResumeFormFieldsHtml({
        type: 'object',
        properties: { ratio: { type: 'number' }, count: { type: 'integer' } },
      } as JsonModelSchemaType);

      expect(html).toContain('<input type="number" id="ratio" name="ratio" step="any"');
      expect(html).toContain('<input type="number" id="count" name="count" />');
    });
  });
});

describe('external resume form with if/then/else rules', () => {
  const kindIs = (kind: string) => ({ properties: { kind: { const: kind } }, required: ['kind'] });
  const schema = {
    properties: { kind: { type: 'string', enum: ['bug', 'idea'] } },
    required: ['kind'],
    if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
    then: { properties: { steps: { type: 'string' } }, required: ['steps'] },
  } as JsonModelSchemaType;

  it('renders the branch fields without marking them required', () => {
    const html = buildExternalResumeFormFieldsHtml(schema);
    expect(html).toContain('name="steps"');
    expect(html).not.toMatch(/name="steps"[^>]*required/);
  });

  it('parses a branch field and validates the active branch', () => {
    const input = parseExternalResumeFormBody({ kind: 'bug', steps: 'open it' }, schema);
    expect(validateExternalResumeInput(input, schema)).toEqual({ kind: 'bug', steps: 'open it' });
    expect(() =>
      validateExternalResumeInput(parseExternalResumeFormBody({ kind: 'bug' }, schema), schema)
    ).toThrow();
  });

  it('sets an unchecked box of a branch to `false` only while its branch applies', () => {
    const withBox = {
      properties: { kind: { type: 'string' } },
      allOf: [
        { if: kindIs('bug'), then: { properties: { urgent: { type: 'boolean' } } } },
        { if: { required: ['urgent'] }, then: { required: ['owner'] } },
      ],
    } as unknown as JsonModelSchemaType;
    expect(parseExternalResumeFormBody({ kind: 'idea' }, withBox)).toEqual({ kind: 'idea' });
    expect(parseExternalResumeFormBody({ kind: 'bug' }, withBox)).toEqual({
      kind: 'bug',
      urgent: false,
    });
  });

  it('sets an unchecked box of a branch that a `false` box applies', () => {
    const chained = {
      properties: { kind: { type: 'string' } },
      allOf: [
        { if: kindIs('bug'), then: { properties: { urgent: { type: 'boolean' } } } },
        {
          if: { properties: { urgent: { const: false } }, required: ['urgent'] },
          then: { properties: { confirmed: { type: 'boolean' } }, required: ['confirmed'] },
        },
      ],
    } as unknown as JsonModelSchemaType;
    expect(parseExternalResumeFormBody({ kind: 'bug' }, chained)).toEqual({
      kind: 'bug',
      urgent: false,
      confirmed: false,
    });
  });

  // Each box applies only once the box before it is `false`: one more box per pass.
  const boxChain = (length: number) =>
    ({
      properties: { kind: { type: 'string' } },
      allOf: Array.from({ length }, (_, i) => ({
        if:
          i === 0
            ? kindIs('bug')
            : { properties: { [`b${i - 1}`]: { const: false } }, required: [`b${i - 1}`] },
        then: { properties: { [`b${i}`]: { type: 'boolean' } } },
      })),
    }) as unknown as JsonModelSchemaType;

  it('fills every box of the longest chain a schema allows', () => {
    const input = parseExternalResumeFormBody({ kind: 'bug' }, boxChain(50));
    expect(Object.keys(input)).toHaveLength(51);
  });

  it('stops filling boxes after a fixed number of passes', () => {
    const input = parseExternalResumeFormBody({ kind: 'bug' }, boxChain(80));
    expect(Object.keys(input).length).toBeLessThan(81);
  });

  it('drops a filled box whose branch a later `false` box switches off', () => {
    const switchedOff = {
      properties: { kind: { type: 'string' } },
      allOf: [
        {
          if: { properties: { muted: { const: false } }, required: ['muted'] },
          else: { properties: { urgent: { type: 'boolean' } } },
        },
        { if: kindIs('bug'), then: { properties: { muted: { type: 'boolean' } } } },
        {
          if: { properties: { urgent: { const: false } }, required: ['urgent'] },
          then: { required: ['owner'] },
        },
      ],
    } as unknown as JsonModelSchemaType;
    expect(parseExternalResumeFormBody({ kind: 'bug' }, switchedOff)).toEqual({
      kind: 'bug',
      muted: false,
    });
  });
});
