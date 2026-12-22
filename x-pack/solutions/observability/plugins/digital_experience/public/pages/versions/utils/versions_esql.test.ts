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
  vitalByVersionQuery,
  type VersionsQueryParams,
} from './versions_esql';

const params: VersionsQueryParams = {
  serviceName: 'storefront-web',
  environment: '',
  indices: LOCAL_INDICES,
};

const QUERIES: Array<[string, string]> = [
  ['sessions', sessionsByVersionQuery(params)],
  ['lcp', vitalByVersionQuery(params, 'lcp')],
  ['js errors', jsErrorsByVersionQuery(params)],
];

describe('versions ES|QL', () => {
  it.each(QUERIES)('reads the browser events of the application: %s', (_, query) => {
    expect(query).toContain('FROM logs-*.otel-*');
    expect(query).toContain('"storefront-web"');
    expect(query).toContain('webjs');
  });

  it.each(QUERIES)(
    'reads the version as the Overview does and drops documents without one: %s',
    (_, query) => {
      expect(query).toContain('resource.attributes.service.version');
      expect(query).toContain('attributes.service.version');
      expect(query).toContain('version IS NOT NULL');
    }
  );

  it.each(QUERIES)('has a series per version per bucket of the time range: %s', (_, query) => {
    expect(query).toMatch(/BY time = BUCKET\(@timestamp, 50, \?_tstart, \?_tend\), version/);
  });

  it.each(QUERIES)(
    'reads up to 10,000 rows, not the 1,000 ES|QL cuts a query without a LIMIT to: %s',
    (_, query) => {
      expect(query).toMatch(/\| SORT time\s+\| LIMIT 10000$/);
    }
  );

  it('narrows by the environment unless all are selected', () => {
    expect(sessionsByVersionQuery(params)).not.toContain('production');
    expect(sessionsByVersionQuery({ ...params, environment: 'production' })).toContain(
      '"production"'
    );
  });

  it('escapes the application name', () => {
    expect(sessionsByVersionQuery({ ...params, serviceName: 'a"b' })).toContain('"a\\"b"');
  });

  it('counts the sessions of each version, page loads too, as the Overview does', () => {
    const query = sessionsByVersionQuery(params);

    expect(query).toContain('COUNT_DISTINCT(session)');
    expect(query).toContain('"browser.navigation_timing"');
    // The range first, so Lens takes @timestamp as the time field
    expect(query).toMatch(/WHERE @timestamp >= \?_tstart AND @timestamp <= \?_tend/);
  });

  it.each(['lcp', 'inp', 'cls'] as const)(
    'takes the 75th percentile of %s per version, as the Overview trend does',
    (vital) => {
      const query = vitalByVersionQuery({ ...params, environment: 'production' }, vital);

      expect(query).toContain('"production"');
      expect(query).toContain('browser.web_vital');
      expect(query).toContain(`== "${vital}"`);
      expect(query).toContain('PERCENTILE(');
    }
  );

  it('divides the JS errors by the page loads of each version and bucket', () => {
    const query = jsErrorsByVersionQuery(params);

    expect(query).toContain('browser.navigation_timing');
    expect(query).toContain('"exception"');
    expect(query).toContain('CASE(loads > 0, TO_DOUBLE(errors) / loads)');
  });
});
