/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildIncludesIgnoringCase } from './includes_ignoring_case';

describe('buildIncludesIgnoringCase', () => {
  it.each([
    ['host-a', 'HOST-', true],
    ['HOST-A', 'host-', true],
    ['host-a', 'host-ab', false],
    ['host-a', 'hosx', false],
    // The search matches anywhere in the value, not only at its start.
    ['svc-71.abcorp-cdn.net', 'abcorp-cdn', true],
    ['svc-71.abcorp-cdn.net', 'ABCORP-CDN.NET', true],
    ['svc-71.abcorp-cdn.net', '.net', true],
    ['svc-71.abcorp-cdn.net', 'cdn.org', false],
    ['10.0.0.8', '0.0.8', true],
    ['10.0.0.8', '10.0.0.8', true],
    ['10.0.0.8', '10.0.0.80', false],
    ['10.0.0.8', '', true],
    ['', 'a', false],
    // A partial match before the real one does not stop the search.
    ['aab', 'ab', true],
    // Each search character matches itself or its other case, as a case-insensitive query folds it.
    ['ÉCLAIR', 'é', true],
    ['éclat', 'É', true],
    ['un ÉCLAIR', 'éc', true],
    // Σ, σ and the final ς all match one another, as Elasticsearch folds them.
    ['ΟΔΟΣΑ', 'ΟΔΟΣ', true],
    ['οδοσβ', 'ΟΔΟΣ', true],
    ['ΟΔΟΣΑ', 'οδος', true],
    ['ΑΟΔΟΣ', 'οδος', true],
    ['οδοσβ', 'οδος', true],
    ['ΣΊΣΥΦΟΣ', 'ς', true],
    // A character matches its whole case-folding class, not only its lowercase and uppercase.
    ['Ǆemal', 'ǅ', true],
    ['ǅemal', 'ǆ', true],
    ['\u212Aelvin', 'k', true],
    ['Kelvin', '\u212A', true],
    // Lowercasing the value would turn İ into "i̇" and match a search for i.
    ['İzmir', 'iz', false],
    ['istanbul', 'İ', true],
    ['to istanbul', 'İST', true],
    // İ and ı also match their Java lowercase i and uppercase I, but not the other way round.
    ['ISTANBUL', 'İ', false],
    ['ÉCLAIR', 'ı', true],
    ['ılık', 'I', false],
    ['ılık', 'i', false],
    // ß and ẞ fold together; ß never matches "ss".
    ['SSX', 'ß', false],
    ['straße', 'STRAß', true],
    ['die straße', 'aße', true],
    ['ẞTRASSE', 'ß', true],
    ['straße', 'ẞ', true],
    // Regular expression characters in the search match only themselves.
    ['C:\\a*b?.exe', 'a*b?.', true],
    ['host-a', 'h.st', false],
    ['f(x) [y]', '(x) [y]', true],
    ['a|b', 'a|c', false],
    ['^start$', '^start$', true],
  ])('%j contains %j: %s', (value, search, expected) => {
    expect(buildIncludesIgnoringCase(search)(value)).toBe(expected);
  });

  it('gives the same answer each time one test is reused', () => {
    const includesHost = buildIncludesIgnoringCase('HOST');

    expect(['host-a', 'host-a', 'x', 'Host-b'].map((value) => includesHost(value))).toEqual([
      true,
      true,
      false,
      true,
    ]);
  });
});
