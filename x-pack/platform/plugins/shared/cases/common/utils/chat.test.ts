/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { extractChatAssigneeUids, trimAndTruncate } from './chat';

describe('trimAndTruncate', () => {
  it.each([undefined, null, 5, '', '   '])('returns undefined for %p', (value) => {
    expect(trimAndTruncate(value, 10)).toBeUndefined();
  });

  it('trims and cuts to the max length', () => {
    expect(trimAndTruncate('  hello world  ', 5)).toBe('hello');
    expect(trimAndTruncate('  hi ', 5)).toBe('hi');
  });
});

describe('extractChatAssigneeUids', () => {
  it('accepts a list, trims, drops blanks and non-strings, and dedupes', () => {
    expect(extractChatAssigneeUids({ assignees: [' u1 ', 'u1', '', 7, 'u2'] })).toEqual([
      'u1',
      'u2',
    ]);
  });

  it('accepts a single uid', () => {
    expect(extractChatAssigneeUids({ assignees: ' u1 ' })).toEqual(['u1']);
  });

  it('returns an empty list without assignees', () => {
    expect(extractChatAssigneeUids(undefined)).toEqual([]);
    expect(extractChatAssigneeUids({ assignees: 5 })).toEqual([]);
  });
});
