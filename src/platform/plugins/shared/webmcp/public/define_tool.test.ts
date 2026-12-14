/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import { defineTool, type DefineToolInput } from './define_tool';
import { DEFAULT_TOOL_LIMITS } from './types';

const base: DefineToolInput<unknown, { id: string }, { id: string }> = {
  name: 'sample_tool',
  description: '  Reads a thing.  ',
  input: z.object({ id: z.string() }).strict(),
  output: z.object({ id: z.string() }).strict(),
  annotations: { readOnlyHint: true },
  handler: (_ctx, input) => ({ ok: true, data: input }),
};

describe('defineTool', () => {
  it('applies defaults and trims the description', () => {
    const def = defineTool(base);
    expect(def.description).toBe('Reads a thing.');
    expect(def.annotations).toEqual({
      readOnlyHint: true,
      consequentialHint: false,
      untrustedContentHint: false,
      debugging: true,
    });
    expect(def.limits).toEqual(DEFAULT_TOOL_LIMITS);
    expect(def.examples).toEqual([]);
    expect(def.availability({})).toEqual({ status: 'available' });
  });

  it('derives consequentialHint from readOnlyHint unless given', () => {
    expect(defineTool({ ...base, annotations: { readOnlyHint: false } }).annotations).toMatchObject(
      {
        consequentialHint: true,
      }
    );
    expect(
      defineTool({ ...base, annotations: { readOnlyHint: false, consequentialHint: false } })
        .annotations
    ).toMatchObject({ consequentialHint: false });
  });

  it('merges partial limits over the defaults', () => {
    expect(defineTool({ ...base, limits: { deadlineMs: 5 } }).limits).toEqual({
      ...DEFAULT_TOOL_LIMITS,
      deadlineMs: 5,
    });
  });

  it.each([
    ['name', { name: 'Bad-Name' }, /snake_case/],
    ['description', { description: '   ' }, /must not be empty/],
    ['limit', { limits: { deadlineMs: 0 } }, /deadlineMs/],
    [
      'example code',
      { examples: [{ name: 'x', input: {}, expect: { ok: false, code: 'nope' } }] },
      /code/,
    ],
  ])('rejects an invalid %s with a readable message', (_label, override, pattern) => {
    expect(() => defineTool({ ...base, ...(override as Partial<typeof base>) })).toThrow(pattern);
  });
});
