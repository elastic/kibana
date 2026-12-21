/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { flattenObjectKeys } from './flatten_object_keys';

describe('flattenObjectKeys', () => {
  it('joins the path to each leaf with dots', () => {
    expect(
      flattenObjectKeys({ session: { user_agents: ['curl'], source_ips: ['10.0.0.1'] }, n: 3 })
    ).toEqual({ 'session.user_agents': ['curl'], 'session.source_ips': ['10.0.0.1'], n: 3 });
  });

  it('treats arrays, null and empty objects as leaves', () => {
    expect(flattenObjectKeys({ a: [{ b: 1 }], c: null, d: {} })).toEqual({
      a: [{ b: 1 }],
      c: null,
      d: {},
    });
  });

  it('returns a value that is not a plain object unchanged', () => {
    expect(flattenObjectKeys(undefined)).toBeUndefined();
    expect(flattenObjectKeys('text')).toBe('text');
    expect(flattenObjectKeys(['a'])).toEqual(['a']);
  });
});
