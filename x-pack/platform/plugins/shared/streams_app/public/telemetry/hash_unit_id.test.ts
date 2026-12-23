/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { hashUnitId } from './hash_unit_id';

describe('hashUnitId', () => {
  it('returns the SHA-256 hex digest of the unit ID', () => {
    expect(hashUnitId('default')).toBe(
      '37a8eec1ce19687d132fe29051dca629d164e2c4958ba141d5f4133a33f0688f'
    );
  });

  it('does not contain the unit ID', () => {
    expect(hashUnitId('default')).not.toContain('default');
  });
});
