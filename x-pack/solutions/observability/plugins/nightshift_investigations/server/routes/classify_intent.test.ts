/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { classifyIntentRoute, MAX_CLASSIFY_TEXT_LENGTH } from './classify_intent';

const { params } = classifyIntentRoute['POST /internal/nightshift/intent_router/_classify'];
const body = params.shape.body;

describe('POST /internal/nightshift/intent_router/_classify', () => {
  it('accepts a mention with a strategy override', () => {
    expect(
      body.safeParse({ text: 'checkout is down', strategies: ['vector', 'llm'] }).success
    ).toBe(true);
  });

  it.each([
    ['empty text', { text: '' }],
    ['oversized text', { text: 'a'.repeat(MAX_CLASSIFY_TEXT_LENGTH + 1) }],
    ['an empty strategy list', { text: 'hi', strategies: [] }],
    ['an unknown strategy', { text: 'hi', strategies: ['keyword'] }],
    ['too many strategies', { text: 'hi', strategies: ['vector', 'decision', 'llm', 'vector'] }],
  ])('rejects %s', (_label, input) => {
    expect(body.safeParse(input).success).toBe(false);
  });
});
