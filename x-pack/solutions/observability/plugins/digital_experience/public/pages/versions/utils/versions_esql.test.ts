/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../../../../common/indices';
import {
  jsErrorsByVersionQuery,
  sessionsByVersionQuery,
  versionsTableQuery,
  vitalByVersionQuery,
  type VersionsQueryParams,
} from './versions_esql';

const params: VersionsQueryParams = {
  serviceName: 'storefront-web',
  environment: '',
  indices: LOCAL_INDICES,
};

const QUERIES: Array<[string, string]> = [
  ['table', versionsTableQuery(params)],
  ['sessions', sessionsByVersionQuery(params)],
  ['lcp', vitalByVersionQuery(params, 'lcp')],
  ['js errors', jsErrorsByVersionQuery(params)],
];

describe('versions ES|QL', () => {
  it.each(QUERIES)(
    'reads the browser events of the application in the time range: %s',
    (_, query) => {
      expect(query).toContain('FROM logs-*.otel-*');
      // The range first, so Lens takes @timestamp as the time field
      expect(query).toMatch(/WHERE @timestamp >= \?_tstart AND @timestamp <= \?_tend/);
      expect(query).toContain('"storefront-web"');
      expect(query).toContain('webjs');
    }
  );

  it.each(QUERIES)(
    'reads the version as the Overview does and drops documents without one: %s',
    (_, query) => {
      expect(query).toContain('resource.attributes.service.version');
      expect(query).toContain('attributes.service.version');
      expect(query).toContain('version IS NOT NULL');
    }
  );

  it('narrows by the environment unless all are selected', () => {
    expect(versionsTableQuery(params)).not.toContain('production');
    expect(versionsTableQuery({ ...params, environment: 'production' })).toContain('"production"');
  });

  it('escapes the application name', () => {
    expect(versionsTableQuery({ ...params, serviceName: 'a"b' })).toContain('"a\\"b"');
  });

  it('lists the versions the newest first seen first, with a row cap', () => {
    const query = versionsTableQuery(params);

    expect(query).toContain('BY version');
    expect(query).toMatch(/SORT first_seen DESC, version/);
    expect(query).toMatch(/LIMIT 50/);
    expect(query).toMatch(
      /KEEP version, sessions, page_loads, lcp, errors_per_load, first_seen, last_seen/
    );
  });

  it('counts the sessions of each version per bucket of the time range', () => {
    const query = sessionsByVersionQuery(params);

    expect(query).toContain('COUNT_DISTINCT(session)');
    // Page loads too, as the Overview's table counts them
    expect(query).toContain('"browser.navigation_timing"');
    expect(query).toContain('BUCKET(@timestamp, 50, ?_tstart, ?_tend)');
    expect(query).toMatch(/BY time = BUCKET\(.*\), version/);
  });

  it.each(['lcp', 'inp', 'cls'] as const)(
    'takes the 75th percentile of %s per version',
    (vital) => {
      const query = vitalByVersionQuery(params, vital);

      expect(query).toContain('browser.web_vital');
      expect(query).toContain(`vital == "${vital}"`);
      expect(query).toContain('PERCENTILE(vital_value, 75)');
    }
  );

  it('divides the JS errors by the page loads of each version and bucket', () => {
    const query = jsErrorsByVersionQuery(params);

    expect(query).toContain('browser.navigation_timing');
    expect(query).toContain('"exception"');
    expect(query).toContain('CASE(loads > 0, TO_DOUBLE(errors) / loads)');
  });
});
