/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { PAGE_INPUT_REQUIRED_MESSAGE, validatePageInputs } from './page_inputs';
import type { PageInputs } from '../schema/triggers/page_trigger_schema';

const bugSchema: PageInputs = {
  type: 'object',
  properties: {
    summary: { type: 'string', minLength: 3 },
    contact_email: { type: 'string', format: 'email' },
    count: { type: 'number' },
    severity: { type: 'string', enum: ['low', 'high'] },
  },
  required: ['summary', 'severity'],
};

const listSchema = (list: Record<string, unknown>): PageInputs =>
  ({
    type: 'object',
    properties: {
      topics: { type: 'array', items: { type: 'string' }, ...list },
      tags: { type: 'array', items: { type: 'string' } },
    },
    required: ['topics'],
  }) as PageInputs;

describe('validatePageInputs', () => {
  it('accepts a complete submission and drops undeclared fields', () => {
    expect(
      validatePageInputs(bugSchema, { summary: 'Login fails', severity: 'high', extra: 'x' })
    ).toEqual({ success: true, data: { summary: 'Login fails', severity: 'high' } });
  });

  it('reports a missing field and a missing choice as required', () => {
    expect(validatePageInputs(bugSchema, {})).toEqual({
      success: false,
      issues: [
        { path: ['summary'], message: PAGE_INPUT_REQUIRED_MESSAGE },
        { path: ['severity'], message: PAGE_INPUT_REQUIRED_MESSAGE },
      ],
    });
  });

  it('keeps the message of a filled field that fails a check', () => {
    const result = validatePageInputs(bugSchema, {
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
      expect(message).not.toBe(PAGE_INPUT_REQUIRED_MESSAGE);
    }
  });

  it('rejects an empty required list and keeps an empty optional list', () => {
    expect(validatePageInputs(listSchema({}), { topics: [], tags: [] })).toEqual({
      success: false,
      issues: [{ path: ['topics'], message: PAGE_INPUT_REQUIRED_MESSAGE }],
    });
    expect(validatePageInputs(listSchema({}), { topics: ['a'], tags: [] })).toEqual({
      success: true,
      data: { topics: ['a'], tags: [] },
    });
  });

  it('rejects an empty required list that has a default', () => {
    expect(validatePageInputs(listSchema({ default: [] }), { topics: [] }).success).toBe(false);
    expect(validatePageInputs(listSchema({ default: ['a'] }), { topics: [] }).success).toBe(false);
  });

  it('keeps a field named like an object method', () => {
    const schema = {
      type: 'object',
      properties: { toString: { type: 'string' } },
      required: ['toString'],
    } as PageInputs;

    expect(validatePageInputs(schema, {}).success).toBe(false);
    expect(validatePageInputs(schema, { toString: 'x' })).toEqual({
      success: true,
      data: { toString: 'x' },
    });
  });
});
