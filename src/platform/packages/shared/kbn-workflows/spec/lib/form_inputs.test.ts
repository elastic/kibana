/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { FORM_INPUT_REQUIRED_MESSAGE, validateFormInputs } from './form_inputs';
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

  it('rejects every value of a field whose pattern RE2 can not compile', () => {
    const schema = {
      type: 'object',
      properties: { code: { type: 'string', pattern: '^(?=.*[0-9])[a-z0-9]+$' } },
    } as FormInputs;

    const result = validateFormInputs(schema, { code: 'abc1' });

    expect(result).toEqual({
      success: false,
      issues: [{ path: ['code'], message: expect.stringContaining('is not supported') }],
    });
  });

  it('matches a pattern RE2 can not compile with RegExp in native mode', () => {
    const schema = {
      type: 'object',
      properties: { code: { type: 'string', pattern: '^(?=.*[0-9])[a-z0-9]+$' } },
    } as FormInputs;
    const options = { unsupportedPattern: 'native' } as const;

    expect(validateFormInputs(schema, { code: 'abc1' }, options)).toEqual({
      success: true,
      data: { code: 'abc1' },
    });
    expect(validateFormInputs(schema, { code: 'abc' }, options).success).toBe(false);
  });

  it('rejects every value of a field whose pattern compiles to a too large RE2 program', () => {
    const schema = {
      type: 'object',
      properties: { code: { type: 'string', pattern: '^[a-z]{1,1000}[a-z]{1,1000}$' } },
    } as FormInputs;

    const result = validateFormInputs(schema, { code: 'abc' });

    expect(result).toEqual({
      success: false,
      issues: [{ path: ['code'], message: expect.stringContaining('is too large') }],
    });
  });

  it('matches a pattern with nested quantifiers without backtracking', () => {
    const schema = {
      type: 'object',
      properties: { code: { type: 'string', pattern: '^(a+)+$' } },
    } as FormInputs;

    const start = performance.now();
    const result = validateFormInputs(schema, { code: `${'a'.repeat(40)}b` });

    expect(performance.now() - start).toBeLessThan(100);
    expect(result.success).toBe(false);
  });
});
