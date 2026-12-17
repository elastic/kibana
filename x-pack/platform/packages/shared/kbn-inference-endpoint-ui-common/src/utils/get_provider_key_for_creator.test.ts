/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getProviderKeyForCreator } from './get_provider_key_for_creator';

describe('getProviderKeyForCreator', () => {
  it.each([
    ['Anthropic', 'anthropic'],
    ['Elastic', 'elastic'],
    ['Google', 'googleaistudio'],
    ['OpenAI', 'openai'],
    ['Jina', 'jinaai'],
    ['Microsoft', 'azureopenai'],
  ])('%s → %s', (creator, expectedKey) => {
    expect(getProviderKeyForCreator(creator)).toBe(expectedKey);
  });

  it('returns undefined for unknown creators', () => {
    expect(getProviderKeyForCreator('UnknownCorp')).toBeUndefined();
  });
});
