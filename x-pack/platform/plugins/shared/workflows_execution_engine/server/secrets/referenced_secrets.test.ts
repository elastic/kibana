/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { findReferencedSecrets, usesSecrets } from './referenced_secrets';

describe('usesSecrets', () => {
  it('finds a use of secrets at any depth', () => {
    expect(usesSecrets({ with: { headers: [{ a: '{{ secrets.token }}' }] } })).toBe(true);
  });

  it('ignores a text that names secrets without using them', () => {
    expect(usesSecrets({ a: '{{ inputs.secrets.token }}', b: 'rotate the secrets' })).toBe(false);
  });
});

describe('findReferencedSecrets', () => {
  it('finds each name once, in every string at any depth', () => {
    expect(
      findReferencedSecrets({
        url: 'https://x/{{ secrets.token }}',
        headers: [{ a: '{{ secrets.token }}', b: '{{ secrets.other_key }}' }],
        note: '{{ inputs.secrets.ignored }}',
      })
    ).toEqual({ names: ['token', 'other_key'], transformsSecrets: false });
  });

  it('finds a transform in any string, even one that names no secret', () => {
    expect(
      findReferencedSecrets({
        url: 'https://x/{{ secrets.token }}',
        headers: [{ a: '{{ secrets[inputs.key] }}' }],
      })
    ).toEqual({ names: ['token'], transformsSecrets: true });
  });
});
