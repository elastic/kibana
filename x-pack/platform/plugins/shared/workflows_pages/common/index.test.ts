/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getWorkflowPageApiPath, parseWorkflowPagePath } from '.';

describe('parseWorkflowPagePath', () => {
  it('reads the link id', () => {
    expect(parseWorkflowPagePath('/pages/abc_-9')).toBe('abc_-9');
  });

  it('accepts a trailing slash', () => {
    expect(parseWorkflowPagePath('/pages/abc/')).toBe('abc');
  });

  it.each([
    ['another app', '/app/workflows'],
    ['a missing link id', '/pages/'],
    ['an extra segment', '/pages/abc/extra'],
    ['a character outside base64url', '/pages/a%20b'],
  ])('returns undefined for %s', (_, path) => {
    expect(parseWorkflowPagePath(path)).toBeUndefined();
  });
});

describe('getWorkflowPageApiPath', () => {
  it('puts the link id in the API path', () => {
    expect(getWorkflowPageApiPath('abc')).toBe('/internal/workflows/pages/abc');
  });
});
