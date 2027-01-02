/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  FORM_INPUT_MAX_ISSUES,
  FORM_INPUT_REQUIRED_MESSAGE,
  validateFormInputs,
} from './form_inputs';
import type { FormInputs } from '../schema/triggers/form_trigger_schema';

const bugSchema: FormInputs = {
  type: 'object',
  properties: {
    summary: { type: 'string', minLength: 3 },
    contact_email: { type: 'string', format: 'email' },
    count: { type: 'number' },
    severity: { type: 'string', enum: ['low', 'high'] },
  },
  required: ['summary', 'severity'],
};

const listSchema = (list: Record<string, unknown>): FormInputs =>
  ({
    type: 'object',
    properties: {
      topics: { type: 'array', items: { type: 'string' }, ...list },
      tags: { type: 'array', items: { type: 'string' } },
    },
    required: ['topics'],
  }) as FormInputs;

describe('validateFormInputs', () => {
  it('accepts a complete submission and drops undeclared fields', () => {
    expect(
      validateFormInputs(bugSchema, { summary: 'Login fails', severity: 'high', extra: 'x' })
    ).toEqual({ success: true, data: { summary: 'Login fails', severity: 'high' } });
  });

  it('reports a missing field and a missing choice as required', () => {
    expect(validateFormInputs(bugSchema, {})).toEqual({
      success: false,
      issues: [
        { path: ['summary'], message: FORM_INPUT_REQUIRED_MESSAGE },
        { path: ['severity'], message: FORM_INPUT_REQUIRED_MESSAGE },
      ],
    });
  });

  it('keeps the message of a filled field that fails a check', () => {
    const result = validateFormInputs(bugSchema, {
      summary: 'ab',
      contact_email: 'not-an-email',
      count: 'many',
      severity: 'urgent',
    });

    expect(result.success).toBe(false);
    const issues = result.success ? [] : result.issues;
    expect(issues.map(({ path }) => path)).toEqual([
      ['summary'],
      ['contact_email'],
      ['count'],
      ['severity'],
    ]);
    for (const { message } of issues) {
      expect(message).not.toBe(FORM_INPUT_REQUIRED_MESSAGE);
    }
  });

  it('rejects an empty required list and keeps an empty optional list', () => {
    expect(validateFormInputs(listSchema({}), { topics: [], tags: [] })).toEqual({
      success: false,
      issues: [{ path: ['topics'], message: FORM_INPUT_REQUIRED_MESSAGE }],
    });
    expect(validateFormInputs(listSchema({}), { topics: ['a'], tags: [] })).toEqual({
      success: true,
      data: { topics: ['a'], tags: [] },
    });
  });

  it('rejects an empty required list that has a default', () => {
    expect(validateFormInputs(listSchema({ default: [] }), { topics: [] }).success).toBe(false);
    expect(validateFormInputs(listSchema({ default: ['a'] }), { topics: [] }).success).toBe(false);
  });

  it('keeps a field named like an object method', () => {
    const schema = {
      type: 'object',
      properties: { toString: { type: 'string' } },
      required: ['toString'],
    } as FormInputs;

    expect(validateFormInputs(schema, {}).success).toBe(false);
    expect(validateFormInputs(schema, { toString: 'x' })).toEqual({
      success: true,
      data: { toString: 'x' },
    });
  });

  it('rejects a value over the limits, and ignores an undeclared one', () => {
    const long = 'x'.repeat(10_001);

    expect(validateFormInputs(bugSchema, { summary: long, severity: 'high' })).toEqual({
      success: false,
      issues: [{ path: ['summary'], message: expect.stringContaining('10,000 characters') }],
    });
    expect(
      validateFormInputs(bugSchema, { summary: 'Login fails', severity: 'high', extra: long })
        .success
    ).toBe(true);
    expect(
      validateFormInputs(bugSchema, { summary: JSON.parse('['.repeat(20) + ']'.repeat(20)) })
    ).toEqual({
      success: false,
      issues: [{ path: ['summary'], message: expect.stringContaining('nested levels') }],
    });
  });

  it('accepts a string up to the maxLength of its field, over the default limit', () => {
    const schema = {
      type: 'object',
      properties: { logs: { type: 'string', maxLength: 20_000 } },
    } as FormInputs;

    expect(validateFormInputs(schema, { logs: 'x'.repeat(15_000) }).success).toBe(true);
    expect(validateFormInputs(schema, { logs: 'x'.repeat(20_001) })).toEqual({
      success: false,
      issues: [{ path: ['logs'], message: expect.stringContaining('20,000 characters') }],
    });
  });

  describe('with a field that two branches declare', () => {
    const schema = {
      type: 'object',
      properties: { kind: { type: 'string' } },
      if: { properties: { kind: { const: 'crash' } }, required: ['kind'] },
      then: { properties: { details: { type: 'string', maxLength: 20_000 } } },
      else: { properties: { details: { type: 'string' } } },
    } as FormInputs;
    const details = 'x'.repeat(15_000);

    it('uses the maxLength of the active branch', () => {
      expect(validateFormInputs(schema, { kind: 'crash', details }).success).toBe(true);
      expect(validateFormInputs(schema, { kind: 'idea', details })).toEqual({
        success: false,
        issues: [{ path: ['details'], message: expect.stringContaining('10,000 characters') }],
      });
    });
  });

  it('drops a long string of an inactive branch field', () => {
    const schema = {
      type: 'object',
      properties: { kind: { type: 'string' } },
      if: { properties: { kind: { const: 'crash' } }, required: ['kind'] },
      then: { properties: { details: { type: 'string' } } },
    } as FormInputs;

    expect(validateFormInputs(schema, { kind: 'idea', details: 'x'.repeat(10_001) })).toEqual({
      success: true,
      data: { kind: 'idea' },
    });
  });

  it('reports a long string with the other issues', () => {
    const result = validateFormInputs(bugSchema, { summary: 'x'.repeat(10_001), severity: 'no' });

    expect(result.success === false && result.issues.map(({ path }) => path)).toEqual([
      ['summary'],
      ['severity'],
    ]);
  });

  it('returns at most 100 issues', () => {
    const fields = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
    const schema = {
      type: 'object',
      properties: {
        rows: {
          type: 'array',
          items: {
            type: 'object',
            properties: Object.fromEntries(fields.map((name) => [name, { type: 'string' }])),
            required: fields,
          },
        },
      },
    } as FormInputs;

    const result = validateFormInputs(schema, { rows: Array.from({ length: 1000 }, () => ({})) });

    expect(result.success === false && result.issues).toHaveLength(FORM_INPUT_MAX_ISSUES);
  });
});
