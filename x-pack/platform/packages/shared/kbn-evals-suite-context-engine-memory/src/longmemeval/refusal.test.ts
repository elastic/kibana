/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { looksLikeRefusal } from './refusal';

describe('looksLikeRefusal', () => {
  it.each([
    "I don't have any record of that in my memory.",
    'I couldn’t find anything about your trip to Lisbon.',
    'There is no information about this in what I can recall.',
    'That is not mentioned in the conversations I can see.',
    'Could you remind me which museum you mean?',
  ])('flags a refusal: %s', (answer) => {
    expect(looksLikeRefusal(answer)).toBe(true);
  });

  it.each([
    'You visited MoMA on January 8, and the Met on January 15, so 7 days passed.',
    'About 7 days.',
    '',
  ])('does not flag an answer: %s', (answer) => {
    expect(looksLikeRefusal(answer)).toBe(false);
  });

  it('flags a correct answer that hedges, which is the known weakness', () => {
    expect(looksLikeRefusal('It was 7 days, though I do not have the exact time of day.')).toBe(
      true
    );
  });
});
