/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  CHARS_PER_TOKEN,
  estimateUnroundedTextTokens,
  estimateTextTokens,
} from './estimate_tokens';

describe('estimate_tokens', () => {
  it('returns 0 for an empty string', () => {
    expect(estimateUnroundedTextTokens('')).toBe(0);
    expect(estimateTextTokens('')).toBe(0);
  });

  it('counts ASCII code units at four characters per token and rounds up', () => {
    expect(CHARS_PER_TOKEN).toBe(4);
    expect(estimateUnroundedTextTokens('a')).toBe(0.25);
    expect(estimateTextTokens('a')).toBe(1);
    expect(estimateUnroundedTextTokens('abcd')).toBe(1);
    expect(estimateTextTokens('abcd')).toBe(1);
    expect(estimateUnroundedTextTokens('abcde')).toBe(1.25);
    expect(estimateTextTokens('abcde')).toBe(2);
    expect(estimateUnroundedTextTokens('abcdefgh')).toBe(2);
    expect(estimateTextTokens('abcdefgh')).toBe(2);
    expect(estimateUnroundedTextTokens('\x7f')).toBe(0.25);
    expect(estimateUnroundedTextTokens('\x80')).toBe(1);
  });

  it('counts each non-ASCII UTF-16 code unit as one token and sums mixed text', () => {
    expect(estimateUnroundedTextTokens('日本語')).toBe(3);
    expect(estimateTextTokens('日本語')).toBe(3);

    expect(estimateUnroundedTextTokens('café')).toBe(1.75);
    expect(estimateTextTokens('café')).toBe(2);

    expect('🚀'.length).toBe(2);
    expect(estimateUnroundedTextTokens('🚀')).toBe(2);
    expect(estimateTextTokens('🚀')).toBe(2);

    expect(estimateUnroundedTextTokens('ab日cd🚀')).toBe(4);
    expect(estimateTextTokens('ab日cd🚀')).toBe(4);

    expect(estimateUnroundedTextTokens('a日cd🚀')).toBe(3.75);
    expect(estimateTextTokens('a日cd🚀')).toBe(4);
  });
});
