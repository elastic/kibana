/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { findReferencedSecretNames, usesSecrets } from './find_referenced_secret_names';

describe('usesSecrets', () => {
  it('finds a use of secrets at any depth', () => {
    expect(usesSecrets({ with: { headers: [{ a: '{{ secrets.token }}' }] } })).toBe(true);
  });

  it('ignores a text that names secrets without using them', () => {
    expect(usesSecrets({ a: '{{ inputs.secrets.token }}', b: 'rotate the secrets' })).toBe(false);
  });
});

describe('findReferencedSecretNames', () => {
  it('finds each name once, in every string at any depth', () => {
    expect(
      findReferencedSecretNames({
        url: 'https://x/{{ secrets.token }}',
        headers: [{ a: '{{ secrets.token }}', b: '{{ secrets.other_key }}' }],
        note: '{{ inputs.secrets.ignored }}',
      })
    ).toEqual(['token', 'other_key']);
  });
});
