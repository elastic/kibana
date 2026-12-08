/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { startsWithIgnoringCase } from './starts_with_ignoring_case';

describe('startsWithIgnoringCase', () => {
  it.each([
    ['host-a', 'HOST-', true],
    ['HOST-A', 'host-', true],
    ['host-a', 'host-ab', false],
    ['host-a', 'hosx', false],
    // Each search character matches itself or its other case, as a case-insensitive query folds it.
    ['ÉCLAIR', 'é', true],
    ['éclat', 'É', true],
    // A trailing Σ in the search stays Σ here; lowercasing the whole search would make it a final ς.
    ['ΟΔΟΣΑ', 'ΟΔΟΣ', true],
    ['οδοσβ', 'ΟΔΟΣ', true],
    ['ΟΔΟΣΑ', 'οδος', true],
    // Lowercasing the value would turn İ into "i̇" and match a search for i.
    ['İzmir', 'i', false],
    ['istanbul', 'İ', true],
    // ß has no one-character uppercase, so it matches only itself.
    ['SSX', 'ß', false],
    ['straße', 'STRAß', true],
  ])('%j starts with %j: %s', (value, prefix, expected) => {
    expect(startsWithIgnoringCase(value, prefix)).toBe(expected);
  });
});
