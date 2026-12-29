/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseTimeFieldFromESQLQuery } from '@kbn/esql-utils';
import {
  mobileCrashesDiscoverEsql,
  mobilePanelDiscoverEsql,
  mobileNetworkDiscoverEsql,
  mobileSessionDiscoverEsql,
  mobileTabDiscoverEsql,
} from './discover';

describe('mobilePanelDiscoverEsql', () => {
  it('writes the filters and the environment into the query, as Discover takes no params', () => {
    const query = mobilePanelDiscoverEsql(
      {
        serviceName: 'a"b\nc',
        filters: {
          os: [{ value: 'Android', exclude: false }],
          release: [
            { value: '2.0.0', exclude: false },
            { value: '2.1.0', exclude: false },
          ],
          network: [{ value: 'cell', exclude: true }],
        },
      },
      { environment: 'production' }
    );

    expect(query).toContain('`service.name` == "a\\"b\\nc"');
    expect(query).toContain('`resource.attributes.os.name` IN ("Android")');
    expect(query).toContain('`service.version` IN ("2.0.0", "2.1.0")');
    expect(query).toContain(
      '`attributes.network.connection.type` IS NULL OR NOT (`attributes.network.connection.type` IN ("cell"))'
    );
    expect(query).toContain('`service.environment` == "production"');
    // A `?` in a string literal, as in a crash report's regex, is no param
    expect(query.replace(/"(?:[^"\\]|\\.)*"/g, '""')).not.toMatch(/\?(?!_tstart|_tend)/);
  });

  it('filters a crash on the release and OS version that crashed, as the KPIs count it, and shows the documents as sent', () => {
    const query = mobilePanelDiscoverEsql(
      {
        serviceName: 'ride-ios',
        filters: {
          osVersion: [{ value: 'iOS 17', exclude: false }],
          release: [{ value: '8.4.0', exclude: false }],
        },
      },
      {}
    );

    // An EDOT iOS report is sent with the next launch's resource, which may run an update
    expect(query).toContain(
      'WHERE (`service.version` IN ("8.4.0")) AND `resource.attributes.os.name` == "iOS" AND (`resource.attributes.os.version` == "17" OR `resource.attributes.os.version` LIKE "17.*") OR (event_name IN ("app.crash", "crash"))'
    );
    expect(query).toContain(
      'crash_os_version = CASE(crash_os_version != "", crash_os_version, `resource.attributes.os.version`)'
    );
    expect(query).toContain('MV_FIRST(SPLIT(crash_os_version, ".")))) IN ("iOS 17")');
    expect(query).toContain('WHERE crash_release IN ("8.4.0")');
    expect(query).toContain('DROP is_crash, crash_release, crash_os_version');
    expect(query).not.toContain('MV_FIRST(SPLIT(`resource.attributes.os.version`');
  });

  it('reads the documents as they are without a release or OS version filter', () => {
    const query = mobilePanelDiscoverEsql(
      { serviceName: 'ride-ios', filters: { os: [{ value: 'iOS', exclude: false }] } },
      {}
    );

    expect(query).not.toContain('crash_release');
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
    {
      serviceName: 'ride-ios',
      filters: {
        os: [{ value: 'iOS', exclude: false }],
        release: [{ value: '8.4.0', exclude: false }],
      },
    },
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
    expect(esql).toContain('WHERE crash_release IN ("8.4.0")');
    expect(esql).not.toContain('`service.version` IN ("8.4.0")');
    expect(esql).toContain('`resource.attributes.os.name` IN ("iOS")');
    expect(esql).toContain('`service.environment` == "production"');
  });

  it('opens the freezes instead when the tab groups them, by their own timestamp', () => {
    const freezes = mobileCrashesDiscoverEsql(
      { serviceName: 'ride-ios', filters: { release: [{ value: '8.4.0', exclude: false }] } },
      { kind: 'freezes' }
    );

    expect(freezes).toContain('TO_STRING(`attributes.elastic.error.kind`) IN ("anr", "hang")');
    expect(freezes).toContain('EVAL crash_time = @timestamp');
    expect(freezes).not.toContain('event_name');
    expect(freezes).toContain('WHERE crash_release IN ("8.4.0")');
    expect(parseTimeFieldFromESQLQuery(freezes)).toBe('@timestamp');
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

  it('scopes the session query to a remote cluster when given', () => {
    const query = mobileSessionDiscoverEsql({
      serviceName: 'ride-ios',
      sessionId: 'Df831c22',
      cluster: 'eu-west',
    });

    expect(query).toContain('eu-west:traces-*.otel-*');
    expect(query).toContain('eu-west:logs-*.otel-*');
  });
});

describe('mobileTabDiscoverEsql', () => {
  const filters = { serviceName: 'shop-mobile' };

  it.each([
    ['crashes', mobileCrashesDiscoverEsql(filters, { environment: 'production', kind: 'freezes' })],
    ['network', mobileNetworkDiscoverEsql(filters, { environment: 'production' })],
    ['overview', mobilePanelDiscoverEsql(filters, { environment: 'production' })],
    ['alerts', mobilePanelDiscoverEsql(filters, { environment: 'production' })],
  ] as const)('opens the %s tab with its own query', (tab, expected) => {
    expect(
      mobileTabDiscoverEsql(tab, filters, { environment: 'production', crashKind: 'freezes' })
    ).toBe(expected);
  });

  it("filters the Network tab's requests by its KQL query, right after reading the spans", () => {
    const query = mobileTabDiscoverEsql('network', filters, {
      networkKuery: 'attributes.url.path : "/api/search"',
    });

    const [, from, kql] = query.split('\n');
    expect(from).toBe('FROM traces-*.otel-*');
    expect(kql.trim()).toBe('| WHERE KQL("attributes.url.path : \\"/api/search\\"")');
  });

  it('lists the spans the Network tab counts: none without a span id', () => {
    expect(mobileTabDiscoverEsql('network', filters, {})).toContain(
      '| WHERE span_id IS NOT NULL AND @timestamp >= ?_tstart AND @timestamp < ?_tend'
    );
  });

  it.each(['overview', 'crashes'] as const)('leaves the %s tab without the KQL query', (tab) => {
    expect(mobileTabDiscoverEsql(tab, filters, { networkKuery: 'x : "y"' })).not.toContain('KQL(');
  });
});
