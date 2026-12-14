/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { findReferencedSecretNames, mentionsSecrets } from './find_referenced_secret_names';

describe('mentionsSecrets', () => {
  // Each of these reads `secrets` for the Liquid parser, so the quick check must not skip it.
  it.each([
    '{{ secrets.token }}',
    '{{ secrets }}',
    '{{ (0..secrets.token) | size }}',
    '{{ inputs .secrets.token }}',
    '{{ secrets.token ',
  ])('finds %s', (text) => {
    expect(mentionsSecrets({ with: { headers: [{ a: text }] } })).toBe(true);
  });

  it.each(['plain text', '{{ my_secrets.token }}', '{{ secretsauce }}'])(
    'finds nothing in %s',
    (text) => {
      expect(mentionsSecrets({ a: text })).toBe(false);
    }
  );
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
