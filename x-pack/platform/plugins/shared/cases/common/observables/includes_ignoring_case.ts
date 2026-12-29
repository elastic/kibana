/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeRegExp } from 'lodash';

/**
 * Search characters whose Java lowercase or uppercase, which a case-insensitive Elasticsearch query
 * also matches, is outside their case-folding class: each also matches that character exactly.
 */
const ONE_WAY_CASE_MATCHES: Readonly<Record<string, string>> = { İ: 'i', ı: 'I' };

/**
 * Builds a test of whether a value contains `search`, ignoring case the way a `case_insensitive`
 * Elasticsearch query does: each search character matches every character of its Unicode simple
 * case-folding class, as a case-insensitive Unicode regular expression does, and `İ` and `ı` also
 * match `i` and `I`. Lowercasing whole strings would not match, since JavaScript lowercases by
 * context and can expand a character.
 */
export const buildIncludesIgnoringCase = (search: string): ((value: string) => boolean) => {
  const pattern = new RegExp(
    [...search]
      .map((char) => {
        const oneWay = ONE_WAY_CASE_MATCHES[char];
        return oneWay != null ? `(?:${char}|(?-i:${oneWay}))` : escapeRegExp(char);
      })
      .join(''),
    'iu'
  );

  return (value) => pattern.test(value);
};
