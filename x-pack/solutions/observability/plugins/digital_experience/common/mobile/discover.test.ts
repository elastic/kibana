/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseTimeFieldFromESQLQuery } from '@kbn/esql-utils';
import {
  mobileCrashesDiscoverEsql,
  mobileFreezesDiscoverEsql,
  mobilePanelDiscoverEsql,
  mobileSessionDiscoverEsql,
} from './discover';

describe('mobilePanelDiscoverEsql', () => {
  it('writes the filters and the environment into the query, as Discover takes no params', () => {
    const query = mobilePanelDiscoverEsql(
      { serviceName: 'a"b\nc', osName: 'Android', release: '2.0.0' },
      { environment: 'production' }
    );

    expect(query).toContain('`service.name` == "a\\"b\\nc"');
    expect(query).toContain('`resource.attributes.os.name` == "Android"');
    expect(query).toContain('`service.version` == "2.0.0"');
    expect(query).toContain('`service.environment` == "production"');
    expect(query).not.toMatch(/\?(?!_tstart|_tend)/);
  });

  it("keeps Discover's time range without the event at its end, as the panel does", () => {
    const query = mobilePanelDiscoverEsql({ serviceName: 'shop-mobile' }, {});

    expect(query).toContain('@timestamp >= ?_tstart AND @timestamp < ?_tend');
  });

  it('opens the events, newest first, not aggregates, so each crash and stack trace can be read', () => {
    const query = mobilePanelDiscoverEsql({ serviceName: 'shop-mobile' }, {});

    expect(query).not.toMatch(/\bSTATS\b/);
    expect(query).not.toMatch(/\bBUCKET\(/);
    expect(query).not.toMatch(/\bKEEP\b|\bDROP\b|\bLIMIT\b/);
    expect(query.trim()).toMatch(/\| SORT @timestamp DESC$/);
  });

  it('only reads the mobile documents of the application', () => {
    const query = mobilePanelDiscoverEsql({ serviceName: 'shop-mobile' }, {});

    expect(query).toMatch(
      /^SET unmapped_fields = "nullify";\s*FROM traces-\*\.otel-\*, logs-\*\.otel-\*/
    );
    expect(query).toContain('`service.name` == "shop-mobile"');
  });
});

describe('mobileCrashesDiscoverEsql', () => {
  const esql = mobileCrashesDiscoverEsql(
    { serviceName: 'ride-ios', osName: 'iOS', release: '8.4.0' },
    { environment: 'production' }
  );

  it("filters `@timestamp` as Discover's time field, and the crash time on the range", () => {
    // Discover filters the column first compared with `?_tstart` on its range before the query
    // runs, so a crash without an observed time can't be dropped by it.
    expect(esql).toContain(
      'WHERE @timestamp >= ?_tstart AND @timestamp < ?_tend AND crash_time >= ?_tstart'
    );
    expect(parseTimeFieldFromESQLQuery(esql)).toBe('@timestamp');
    expect(esql).not.toContain('crash_start');
    expect(esql).toContain('SORT crash_time DESC');
  });

  it('filters on the release that crashed, with the values written into the text', () => {
    expect(esql).toContain('WHERE crash_release == "8.4.0"');
    expect(esql).not.toContain('`service.version` == "8.4.0"');
    expect(esql).toContain('`resource.attributes.os.name` == "iOS"');
    expect(esql).toContain('`service.environment` == "production"');
  });
});

describe('mobileFreezesDiscoverEsql', () => {
  const esql = mobileFreezesDiscoverEsql(
    { serviceName: 'ride-android', osName: 'Android', release: '8.4.0' },
    { environment: 'production' },
    'anr'
  );

  it.each(['anr', 'hang'] as const)('opens the freezes of its kind only, %s', (kind) => {
    // Read as a string, as another stream may map the kind as another type.
    expect(mobileFreezesDiscoverEsql({ serviceName: 'ride-android' }, {}, kind)).toContain(
      `TO_STRING(\`attributes.elastic.error.kind\`) == "${kind}"`
    );
  });

  it('writes the panel filters and the environment into the query, as Discover takes no params', () => {
    expect(esql).toContain('`service.name` == "ride-android"');
    expect(esql).toContain('`resource.attributes.os.name` == "Android"');
    expect(esql).toContain('`service.version` == "8.4.0"');
    expect(esql).toContain('`service.environment` == "production"');
    expect(esql).not.toMatch(/\?(?!_tstart|_tend)/);
  });

  it("keeps Discover's time range without the event at its end, as the panel does", () => {
    expect(esql).toContain('@timestamp >= ?_tstart AND @timestamp < ?_tend');
    expect(parseTimeFieldFromESQLQuery(esql)).toBe('@timestamp');
  });

  it('reads the logs only, where the freezes are, newest first', () => {
    expect(esql).toMatch(/^SET unmapped_fields = "nullify";\s*FROM logs-\*\.otel-\*\s*\|/);
    expect(esql).not.toContain('traces-');
    expect(esql).not.toMatch(/\bSTATS\b/);
    expect(esql.trim()).toMatch(/\| SORT @timestamp DESC$/);
  });
});

describe('mobileSessionDiscoverEsql', () => {
  it("opens a session's events, oldest first, whatever the case of its id", () => {
    const query = mobileSessionDiscoverEsql({ serviceName: 'ride-ios', sessionId: 'Df831c22' });

    expect(query).toContain('`service.name` == "ride-ios"');
    // EDOT iOS writes `session.id` in uppercase; the crash may have it in another case.
    expect(query).toContain('`attributes.session.id` IN ("Df831c22", "df831c22", "DF831C22")');
    expect(query).not.toMatch(/\?\w/);
    expect(query.trim()).toMatch(/\| SORT @timestamp ASC$/);
  });
});
