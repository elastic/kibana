/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { testSubsets } from './test_subset';

describe('testSubsets', () => {
  it('builds the Playwright tag of a subset', () => {
    expect(testSubsets.playwrightTag('stagingGate')).toBe('@subset/stagingGate');
  });

  it('lists the Playwright tag of every known subset', () => {
    expect(testSubsets.allPlaywrightTags).toEqual(
      testSubsets.all.map((subset) => `@subset/${subset}`)
    );
  });

  describe('isPlaywrightTag', () => {
    it('recognizes a tag in the subset namespace, known or not', () => {
      expect(testSubsets.isPlaywrightTag('@subset/stagingGate')).toBe(true);
      expect(testSubsets.isPlaywrightTag('@subset/typo')).toBe(true);
    });

    it('does not recognize tags outside the namespace', () => {
      expect(testSubsets.isPlaywrightTag('@local-stateful-classic')).toBe(false);
      expect(testSubsets.isPlaywrightTag('@limit/only-fips')).toBe(false);
      // the '@' matters: a bare 'subset/…' is not a Playwright tag
      expect(testSubsets.isPlaywrightTag('subset/stagingGate')).toBe(false);
    });
  });

  describe('fromString', () => {
    it('parses a known subset', () => {
      expect(testSubsets.fromString('stagingGate')).toBe('stagingGate');
    });

    it('rejects an unknown subset and names the valid ones', () => {
      expect(() => testSubsets.fromString('nonsense')).toThrow(
        /Failed to parse the string 'nonsense' as a Scout test subset; valid subsets: stagingGate/
      );
    });

    it('rejects the tag form, which is not a subset name', () => {
      expect(() => testSubsets.fromString('@subset/stagingGate')).toThrow();
    });
  });

  describe('current', () => {
    const originalSubset = process.env.SCOUT_SUBSET;

    afterEach(() => {
      if (originalSubset === undefined) {
        delete process.env.SCOUT_SUBSET;
      } else {
        process.env.SCOUT_SUBSET = originalSubset;
      }
    });

    it('reads the subset from SCOUT_SUBSET, ignoring surrounding whitespace', () => {
      process.env.SCOUT_SUBSET = ' stagingGate ';

      expect(testSubsets.current()).toBe('stagingGate');
    });

    it('resolves to no subset when the variable is unset or empty', () => {
      delete process.env.SCOUT_SUBSET;
      expect(testSubsets.current()).toBeUndefined();

      // An empty value turns the subset off rather than failing, so a caller can export
      // an empty variable instead of building a different command.
      process.env.SCOUT_SUBSET = '';
      expect(testSubsets.current()).toBeUndefined();

      process.env.SCOUT_SUBSET = '   ';
      expect(testSubsets.current()).toBeUndefined();
    });

    it('rejects an unknown subset and names the valid ones', () => {
      process.env.SCOUT_SUBSET = 'nonsense';

      expect(() => testSubsets.current()).toThrow(
        /Failed to parse the string 'nonsense' as a Scout test subset; valid subsets: stagingGate/
      );
    });
  });
});
