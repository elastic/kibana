/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql } from '@elastic/esql';
import { RELEASE_VERSION_PATTERN, VERSION_PATTERN, withLatestReleases } from './queries';

// `RLIKE` matches the whole value, and the patterns only use syntax Lucene and JS read alike.
const isRelease = (version: string) => new RegExp(`^${RELEASE_VERSION_PATTERN}$`).test(version);
const isVersion = (version: string) => new RegExp(`^${VERSION_PATTERN}$`).test(version);

const toQuery = (compose: typeof withLatestReleases) =>
  compose(esql.from('logs-*')).toRequest().query;

/** `count` copies of `identifier`, separated by dots. */
const dotted = (count: number, identifier: string) =>
  Array.from({ length: count }, () => identifier).join('.');

// The boundaries below are those of Elasticsearch's `VersionEncoder`, checked with `TO_VERSION`.
describe('RELEASE_VERSION_PATTERN', () => {
  it.each([
    '0',
    '7',
    '1.2',
    '0.9.0',
    '2.10.0',
    '10.20.30',
    '1.2.3.4',
    '2026.11.23',
    '2147483647',
    '1.1000000000',
    '1.0.2147483647',
    '1.0.0.99999999999999999999',
    `1.0.0.1${'0'.repeat(126)}`,
    dotted(32, '1'),
  ])('compares %s as a version', (version) => {
    expect(isRelease(version)).toBe(true);
  });

  it.each([
    ['empty', ''],
    ['a debug build', 'debug'],
    ['a prefixed release', 'v2.1.0'],
    ['an underscore suffix', '1.0.0_rc1'],
    ['a pre-release, which would beat older releases', '3.0.0-beta'],
    ['a numeric pre-release', '1.0.0-01'],
    ['a build', '1.2.3+45'],
    ['a leading zero, which the version type sorts after every release', '1.02'],
    ['a leading zero on the major', '01.2.3'],
    ['an empty part', '1..2'],
    ['a trailing dot', '1.2.'],
    ['a leading dot', '.1.2'],
    ['spaces', ' 1.2.3 '],
    ['a negative number', '-1.2'],
    ['a major past 2^31 - 1, which TO_VERSION overflows on', '2147483648'],
    ['a minor past 2^31 - 1', '1.2147483648'],
    ['a patch past 2^31 - 1', '1.0.2147483648'],
    ['a fourth number of 128 digits, which TO_VERSION fails on', `1.0.0.1${'0'.repeat(127)}`],
    ['33 numbers, which the version type keeps as raw bytes', dotted(33, '1')],
  ])('leaves out %s (%s)', (_, version) => {
    expect(isRelease(version)).toBe(false);
  });

  it('takes a major as an int does, on either side of every digit of 2^31 - 1', () => {
    const maxInt = 2 ** 31 - 1;
    const numbers = Array.from({ length: 11 }, (_, power) => [
      10 ** power - 1,
      10 ** power,
      maxInt - 10 ** power,
      maxInt + 10 ** power,
    ])
      .flat()
      .filter((major) => major >= 0);

    numbers.forEach((major) =>
      expect([major, isRelease(String(major))]).toEqual([major, major <= maxInt])
    );
  });
});

describe('VERSION_PATTERN', () => {
  it.each([
    '1.2',
    '2.10.0',
    '1.2.3.4',
    '3.0.0-beta',
    '1.0.0-alpha.10',
    '1.0.0-0',
    '1.0.0-0a',
    '1.0.0-x-y',
    '1.0.0--',
    '1.0.0-build20241211130512',
    '2.0.0+45',
    '1.0.0+build.01',
    '1.0.0-a+b-c',
    '1.0.0-2147483647',
    '1.0.0-a2147483648999',
    '1.0.0+99999999999999999999',
    `1.0.0-${dotted(32, 'a')}`,
    `1.0.0+${dotted(32, 'b')}`,
  ])('takes %s as a version the version type orders', (version) => {
    expect(isVersion(version)).toBe(true);
  });

  it.each([
    ['empty', ''],
    ['a debug build', 'debug'],
    ['a prefixed release', 'v2.1.0'],
    ['an underscore', '1.0.0_rc1'],
    ['a pre-release with a leading zero', '1.0.0-rc.01'],
    ['an empty pre-release', '1.0.0-'],
    ['an empty pre-release part', '1.0.0-a..b'],
    ['an underscore in the pre-release', '1.0.0-alpha_1'],
    ['an empty build', '1.0.0+'],
    ['a second build', '1.0.0+a+b'],
    ['a build number in the text', '2024.05.1 (123)'],
    ['a pre-release number past 2^31 - 1, which TO_VERSION overflows on', '1.0.0-rc.2147483648'],
    ['33 pre-release identifiers', `1.0.0-${dotted(33, 'a')}`],
    ['33 build identifiers', `1.0.0+${dotted(33, 'b')}`],
  ])('leaves out %s (%s)', (_, version) => {
    expect(isVersion(version)).toBe(false);
  });
});

describe('withLatestReleases', () => {
  const query = toQuery(withLatestReleases);

  it('leaves out empty releases before anything else', () => {
    expect(query).toContain(
      '| WHERE `service.version` IS NOT NULL AND `service.version` != "" | STATS first_seen'
    );
  });

  it('keeps when each release of each application first showed up', () => {
    expect(query).toContain(
      'STATS first_seen = MIN(@timestamp) BY `service.name`, `service.version`'
    );
  });

  it('dates the documents by the column a query gives', () => {
    expect(
      withLatestReleases(esql.from('logs-*'), esql.exp`release_seen_at`).toRequest().query
    ).toContain('STATS first_seen = MIN(release_seen_at) BY `service.name`, `service.version`');
  });

  it('compares as versions only the releases that match the pattern', () => {
    expect(query).toContain(
      `CASE(\`service.version\` RLIKE "${RELEASE_VERSION_PATTERN}", TO_VERSION(\`service.version\`), NULL)`
    );
    expect(query).toContain('numeric_release = MAX(numeric_release)');
  });

  it('falls back to the release that first showed up last, per application', () => {
    expect(query).toContain('INLINE STATS last_first_seen = MAX(first_seen) BY `service.name`');
    expect(query).toContain(
      'EVAL latest_release = COALESCE(TO_STRING(numeric_release), newest_release)'
    );
  });

  it('breaks a tie of first seen by the highest release as text, so a refresh never changes it', () => {
    // LAST(version, first_seen) would return either of two releases first seen at the same time.
    expect(query).not.toMatch(/\bLAST\(/);
    expect(query).toContain(
      'newest_release = MAX(`service.version`) WHERE first_seen == last_first_seen BY `service.name`'
    );
  });

  it('answers one release per application and nothing else', () => {
    expect(query).toMatch(/\| KEEP `service\.name`, latest_release$/);
  });
});
