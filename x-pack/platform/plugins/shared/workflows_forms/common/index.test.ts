/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getWorkflowFormApiPath, parseWorkflowFormPath } from '.';

describe('parseWorkflowFormPath', () => {
  it('reads the link id', () => {
    expect(parseWorkflowFormPath('/forms/abc_-9')).toBe('abc_-9');
  });

  it('accepts a trailing slash', () => {
    expect(parseWorkflowFormPath('/forms/abc/')).toBe('abc');
  });

  it.each([
    ['another app', '/app/workflows'],
    ['a missing link id', '/forms/'],
    ['an extra segment', '/forms/abc/extra'],
    ['a character outside base64url', '/forms/a%20b'],
  ])('returns undefined for %s', (_, path) => {
    expect(parseWorkflowFormPath(path)).toBeUndefined();
  });
});

describe('getWorkflowFormApiPath', () => {
  it('puts the link id in the API path', () => {
    expect(getWorkflowFormApiPath('abc')).toBe('/internal/workflows/forms/abc');
  });
});
