/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql } from '@elastic/esql';
import {
  RELEASE_VERSION_PATTERN,
  withEnvironmentCounts,
  withLatestReleases,
  withNetworkCounts,
  withNewestReleasesFirst,
  withOsVersionCounts,
  withReleaseCounts,
} from './queries';

// `RLIKE` matches the whole value, and the pattern only uses syntax Lucene and JS read alike.
const isRelease = (version: string) => new RegExp(`^${RELEASE_VERSION_PATTERN}$`).test(version);

const toQuery = (compose: typeof withLatestReleases) =>
  compose(esql.from('logs-*')).toRequest().query;

describe('RELEASE_VERSION_PATTERN', () => {
  it.each(['0', '7', '1.2', '0.9.0', '2.10.0', '10.20.30', '1.2.3.4', '2026.11.23'])(
    'compares %s as a version',
    (version) => {
      expect(isRelease(version)).toBe(true);
    }
  );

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
  ])('leaves out %s (%s)', (_, version) => {
    expect(isRelease(version)).toBe(false);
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

describe('withReleaseCounts', () => {
  it('leaves out empty releases, so the picker never lists one', () => {
    const query = toQuery((composer) => withReleaseCounts(composer, 5));

    expect(query).toContain('WHERE `service.version` IS NOT NULL AND `service.version` != ""');
    expect(query).toMatch(/\| LIMIT 5$/);
  });
});

describe('withNewestReleasesFirst', () => {
  const query = toQuery((composer) => withNewestReleasesFirst(withReleaseCounts(composer, 5)));

  it('orders the most used releases after their cut, numbers as versions, the others after', () => {
    expect(query).toContain('| LIMIT 5 | EVAL numeric_release = CASE(release RLIKE');
    expect(query).toContain(', TO_VERSION(release), NULL)');
    expect(query).toMatch(
      /\| SORT numeric_release DESC NULLS LAST, release DESC \| DROP numeric_release$/
    );
  });
});

describe('withOsVersionCounts', () => {
  it('counts the sessions per OS name and major, without the documents that have no version', () => {
    const query = toQuery(withOsVersionCounts);

    expect(query).toContain(
      'STATS sessions = COUNT_DISTINCT(TO_LOWER(CASE(`attributes.session.id` != "", `attributes.session.id`, NULL))) BY os_version = CASE(`resource.attributes.os.version` IS NULL OR `resource.attributes.os.version` == "", NULL, CONCAT(`resource.attributes.os.name`, " ", MV_FIRST(SPLIT(`resource.attributes.os.version`, "."))))'
    );
    expect(query).toMatch(
      /\| WHERE os_version IS NOT NULL \| SORT sessions DESC, os_version \| LIMIT 100$/
    );
  });
});

describe('withNetworkCounts', () => {
  it('counts the sessions per connection type, without the events that have none', () => {
    const query = toQuery(withNetworkCounts);

    expect(query).toContain('BY network_type = `attributes.network.connection.type`');
    expect(query).toMatch(
      /\| WHERE network_type IS NOT NULL \| SORT sessions DESC, network_type \| LIMIT 100$/
    );
  });
});

describe('withEnvironmentCounts', () => {
  it('counts the documents per environment', () => {
    expect(withEnvironmentCounts(esql.from('logs-*')).toRequest().query).toContain(
      '| STATS docs = COUNT(*) BY `service.environment`, `resource.attributes.deployment.environment.name`'
    );
  });

  it('lists the platforms of each environment with `withPlatforms`', () => {
    expect(
      withEnvironmentCounts(esql.from('logs-*'), { withPlatforms: true }).toRequest().query
    ).toContain('| STATS docs = COUNT(*), platforms = VALUES(platform) BY `service.environment`');
  });
});
