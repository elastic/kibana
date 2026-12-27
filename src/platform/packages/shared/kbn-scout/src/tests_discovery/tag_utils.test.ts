/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  collectUniqueTags,
  getServerRunFlagsFromTags,
  getTestTagsForTarget,
  isScoutTestFile,
  resolveSubset,
  resolveTargetAttributes,
  selectTestsForSubset,
  selectTestsForTargetAttributes,
} from './tag_utils';

describe('getTestTagsForTarget', () => {
  it('returns only @local-* tags for target "local"', () => {
    const result = getTestTagsForTarget('local');
    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBeGreaterThan(0);
    result.forEach((tag) => expect(tag).toMatch(/^@local-/));
  });

  it('returns only @local-stateful-* tags for target "local-stateful-only"', () => {
    const result = getTestTagsForTarget('local-stateful-only');
    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBeGreaterThan(0);
    result.forEach((tag) => expect(tag).toMatch(/^@local-stateful-/));
  });

  it('returns only @cloud-serverless-* tags for target "mki"', () => {
    const result = getTestTagsForTarget('mki');
    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBeGreaterThan(0);
    result.forEach((tag) => expect(tag).toMatch(/^@cloud-serverless-/));
  });

  it('returns only @cloud-stateful-* tags for target "ech"', () => {
    const result = getTestTagsForTarget('ech');
    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBeGreaterThan(0);
    result.forEach((tag) => expect(tag).toMatch(/^@cloud-stateful-/));
  });

  it('returns tags.deploymentAgnostic for target "all"', () => {
    const result = getTestTagsForTarget('all');
    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBeGreaterThan(0);
  });

  it('returns tags.deploymentAgnostic for unknown target (default)', () => {
    const result = getTestTagsForTarget('unknown');
    expect(Array.isArray(result)).toBe(true);
    expect(result).toEqual(getTestTagsForTarget('all'));
  });
});

describe('collectUniqueTags', () => {
  it('returns unique tags from runnable tests', () => {
    const tests = [
      {
        expectedStatus: 'passed',
        location: { file: '/path/to/foo.spec.ts' },
        tags: ['@local-stateful-classic', '@cloud-serverless-search'],
      },
      {
        expectedStatus: 'passed',
        location: { file: '/path/to/bar.spec.ts' },
        tags: ['@local-stateful-classic', '@local-serverless-search'],
      },
    ];
    const result = collectUniqueTags(tests);
    expect(result).toHaveLength(3);
    expect(result).toContain('@local-stateful-classic');
    expect(result).toContain('@cloud-serverless-search');
    expect(result).toContain('@local-serverless-search');
  });

  it('ignores tests without passed expectedStatus', () => {
    const tests = [
      {
        expectedStatus: 'skipped',
        location: { file: '/path/to/foo.spec.ts' },
        tags: ['@local-stateful-classic'],
      },
    ];
    expect(collectUniqueTags(tests)).toEqual([]);
  });

  it('includes tests registered from a shared factory file', () => {
    const tests = [
      {
        expectedStatus: 'passed',
        location: { file: 'test/scout/foo/ui/fixtures/artifact_tabs_suite.ts' },
        tags: ['@local-stateful-classic'],
      },
    ];
    expect(collectUniqueTags(tests)).toEqual(['@local-stateful-classic']);
  });

  it('ignores global setup and teardown hooks', () => {
    const tests = [
      {
        expectedStatus: 'passed',
        location: { file: 'test/scout/foo/ui/parallel_tests/global.setup.ts' },
        tags: ['@local-stateful-classic'],
      },
      {
        expectedStatus: 'passed',
        location: { file: 'test/scout/foo/ui/parallel_tests/global.teardown.ts' },
        tags: ['@local-serverless-security_complete'],
      },
    ];
    expect(collectUniqueTags(tests)).toEqual([]);
    expect(
      isScoutTestFile({
        expectedStatus: 'passed',
        location: { file: 'test/scout/foo/ui/parallel_tests/global.setup.ts' },
      })
    ).toBe(false);
  });

  it('ignores tests without tags', () => {
    const tests = [
      {
        expectedStatus: 'passed',
        location: { file: '/path/to/foo.spec.ts' },
      },
    ];
    expect(collectUniqueTags(tests)).toEqual([]);
  });

  it('returns empty array for empty input', () => {
    expect(collectUniqueTags([])).toEqual([]);
  });

  it('drops limit tags, keeping only test target tags', () => {
    const tests = [
      {
        expectedStatus: 'passed',
        location: { file: '/path/to/foo.spec.ts' },
        tags: ['@local-stateful-classic', '@limit/only-fips'],
      },
    ];
    expect(collectUniqueTags(tests)).toEqual(['@local-stateful-classic']);
  });

  it('drops subset tags, which would otherwise be parsed as a test target', () => {
    const tests = [
      {
        expectedStatus: 'passed',
        location: { file: '/path/to/foo.spec.ts' },
        tags: ['@local-stateful-classic', '@subset/stagingGate'],
      },
    ];
    expect(collectUniqueTags(tests)).toEqual(['@local-stateful-classic']);
    expect(getServerRunFlagsFromTags(collectUniqueTags(tests))).toEqual([
      '--arch stateful --domain classic',
    ]);
  });
});

describe('selectTestsForSubset', () => {
  const plain = { tags: ['@local-stateful-classic'] };
  const inGate = { tags: ['@local-stateful-classic', '@subset/stagingGate'] };

  it('keeps every test when no subset is asked for', () => {
    expect(selectTestsForSubset([plain, inGate], undefined)).toEqual([plain, inGate]);
  });

  it('keeps only the tagged tests when a subset is asked for', () => {
    expect(selectTestsForSubset([plain, inGate], 'stagingGate')).toEqual([inGate]);
  });

  it('keeps nothing when no test carries the tag', () => {
    expect(selectTestsForSubset([plain], 'stagingGate')).toEqual([]);
  });

  it('tolerates a test without tags', () => {
    expect(selectTestsForSubset([{}], 'stagingGate')).toEqual([]);
  });
});

describe('resolveSubset', () => {
  const originalSubset = process.env.SCOUT_SUBSET;

  beforeEach(() => {
    delete process.env.SCOUT_SUBSET;
  });

  afterEach(() => {
    if (originalSubset === undefined) {
      delete process.env.SCOUT_SUBSET;
    } else {
      process.env.SCOUT_SUBSET = originalSubset;
    }
  });

  it('resolves to undefined when nothing is asked for', () => {
    expect(resolveSubset(undefined)).toBeUndefined();
    expect(resolveSubset('')).toBeUndefined();
    expect(resolveSubset('  ')).toBeUndefined();
  });

  it('resolves a known subset, ignoring surrounding whitespace', () => {
    expect(resolveSubset(' stagingGate ')).toBe('stagingGate');
  });

  it('throws on an unknown subset', () => {
    expect(() => resolveSubset('nonsense')).toThrow(/valid subsets: stagingGate/);
  });

  it('falls back to SCOUT_SUBSET when no flag value is given', () => {
    process.env.SCOUT_SUBSET = 'stagingGate';

    expect(resolveSubset(undefined)).toBe('stagingGate');
    expect(resolveSubset('')).toBe('stagingGate');
  });

  it('lets a flag value win over the environment', () => {
    // A bogus env value proves precedence: if the environment were consulted at all when a
    // flag is present, resolution would throw instead of returning the flag value.
    process.env.SCOUT_SUBSET = 'nonsense';

    expect(resolveSubset('stagingGate')).toBe('stagingGate');
  });

  it('throws on an unknown subset in the environment', () => {
    process.env.SCOUT_SUBSET = 'nonsense';

    expect(() => resolveSubset(undefined)).toThrow(/valid subsets: stagingGate/);
  });
});

describe('selectTestsForTargetAttributes', () => {
  const unlimited = { tags: ['@local-stateful-classic'] };
  const onlyFips = { tags: ['@local-stateful-classic', '@limit/only-fips'] };
  const exceptFips = { tags: ['@local-stateful-classic', '@limit/except-fips'] };

  it('keeps unlimited and except-fips tests when no attributes are declared', () => {
    expect(selectTestsForTargetAttributes([unlimited, onlyFips, exceptFips], [])).toEqual([
      unlimited,
      exceptFips,
    ]);
  });

  it('keeps unlimited and only-fips tests when fips is declared', () => {
    expect(selectTestsForTargetAttributes([unlimited, onlyFips, exceptFips], ['fips'])).toEqual([
      unlimited,
      onlyFips,
    ]);
  });

  it('treats tests without tags as unlimited', () => {
    const untagged = {};
    expect(selectTestsForTargetAttributes([untagged], ['fips'])).toEqual([untagged]);
  });

  it('names the offending test when a limit tag is malformed', () => {
    const malformed = {
      title: 'does a thing',
      location: { file: 'test/scout/foo/ui/tests/foo.spec.ts' },
      tags: ['@local-stateful-classic', '@limit/onlyfips'],
    };

    expect(() => selectTestsForTargetAttributes([malformed], [])).toThrow(
      /Invalid Scout test limit tag on test "does a thing" in 'test\/scout\/foo\/ui\/tests\/foo.spec.ts'/
    );
  });
});

describe('resolveTargetAttributes', () => {
  const originalTargetAttributes = process.env.SCOUT_TARGET_ATTRIBUTES;

  afterEach(() => {
    if (originalTargetAttributes === undefined) {
      delete process.env.SCOUT_TARGET_ATTRIBUTES;
    } else {
      process.env.SCOUT_TARGET_ATTRIBUTES = originalTargetAttributes;
    }
  });

  it('parses repeated and comma-separated flag values', () => {
    expect(resolveTargetAttributes(['fips'])).toEqual(['fips']);
    expect(resolveTargetAttributes(['fips', 'fips'])).toEqual(['fips']);
    expect(resolveTargetAttributes([' fips , fips '])).toEqual(['fips']);
  });

  it('falls back to SCOUT_TARGET_ATTRIBUTES when no flag is given', () => {
    process.env.SCOUT_TARGET_ATTRIBUTES = 'fips';

    expect(resolveTargetAttributes(undefined)).toEqual(['fips']);
    expect(resolveTargetAttributes([])).toEqual(['fips']);
  });

  it('lets flag values win over the environment', () => {
    // A bogus env value proves precedence: if the environment were consulted at all when a
    // flag is present, resolution would throw instead of returning the flag value.
    process.env.SCOUT_TARGET_ATTRIBUTES = 'quantum';

    expect(resolveTargetAttributes(['fips'])).toEqual(['fips']);
  });

  it('returns no attributes when neither flag nor environment declares any', () => {
    delete process.env.SCOUT_TARGET_ATTRIBUTES;

    expect(resolveTargetAttributes(undefined)).toEqual([]);
  });

  it('throws on unknown attributes', () => {
    expect(() => resolveTargetAttributes(['quantum'])).toThrow(
      /Failed to parse the string 'quantum' as a Scout test target attribute/
    );
  });
});

describe('getServerRunFlagsFromTags', () => {
  it('returns empty array for empty input', () => {
    expect(getServerRunFlagsFromTags([])).toEqual([]);
  });

  it('returns server run flags for supported playwright tags', () => {
    const result = getServerRunFlagsFromTags(['@local-stateful-classic']);
    expect(result).toContain('--arch stateful --domain classic');
  });

  it('dedupes flags when multiple tag aliases map to the same arch/domain', () => {
    const result = getServerRunFlagsFromTags([
      '@local-stateful-classic',
      '@cloud-stateful-classic',
    ]);
    expect(result).toEqual(['--arch stateful --domain classic']);
  });

  it('returns only flags for supported arch/domain combinations', () => {
    const result = getServerRunFlagsFromTags([
      '@local-stateful-classic',
      '@local-serverless-search',
    ]);
    expect(result).toContain('--arch stateful --domain classic');
    expect(result).toContain('--arch serverless --domain search');
  });
});
