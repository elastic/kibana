/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mobileCrashGroupSummaryQuery } from './mobile_crash_group_queries';

const REBUILD = { changedTo: '2026-11-10T10:01:00.000Z', rebuildFrom: '2026-11-09T10:00:00.000Z' };

describe('mobileCrashGroupSummaryQuery', () => {
  const { query, params } = mobileCrashGroupSummaryQuery(REBUILD, ['Abc-1', 'def'], 500);

  it('reads the on-time mobile events of the batch’s sessions in the rebuild window', () => {
    // The spans too, as the session summary reads them: their network and country are the session's
    expect(query).toContain('FROM traces-*.otel-*, logs-*.otel-* METADATA _index');
    expect(query).toContain('@timestamp >= ?rebuild_from AND @timestamp < ?changed_to');
    expect(query).toContain('telemetry.sdk.name IN ("android", "iOS")');
    expect(query).toContain(
      'NOT COALESCE((event_name IN ("app.crash", "crash")) AND TO_DATETIME(observed_timestamp) + 24 hours < @timestamp'
    );
    expect(params).toEqual([
      { rebuild_from: REBUILD.rebuildFrom },
      { changed_to: REBUILD.changedTo },
    ]);
  });

  it('expands each session id to its lowercase and uppercase, as the keys are lowercased', () => {
    expect(query).toContain('attributes.session.id IN ("Abc-1", "abc-1", "ABC-1", "def", "DEF")');
  });

  it('keeps the crashes and the freezes, dated by when the crash happened', () => {
    expect(query).toContain(
      'WHERE (_index LIKE "logs-*.otel-*" OR _index LIKE ".ds-logs-*.otel-*") AND ((event_name IN ("app.crash", "crash")) OR (TO_STRING(`attributes.elastic.error.kind`) IN ("anr", "hang")))'
    );
    expect(query).toContain(
      'crash_time = CASE(event_name IN ("app.crash", "crash"), LEAST(@timestamp'
    );
  });

  it('fingerprints the records and groups them by service, lowercased session, fingerprint and kind', () => {
    expect(query).toContain(
      'EVAL fingerprint = COALESCE(`attributes.elastic.error.grouping_key`, SHA256('
    );
    expect(query).toContain(
      'BY service = `resource.attributes.service.name`, session = TO_LOWER(`attributes.session.id`), fingerprint, kind, page_key'
    );
    expect(query).not.toContain('kind = LAST(');
  });

  it('summarizes each group by its latest crash, with the release and OS that crashed', () => {
    expect(query).toContain('count = COUNT(*)');
    expect(query).toContain('first_time = MIN(crash_time), last_time = MAX(crash_time)');
    // Every crash's time, so a range counts only the crashes in it
    expect(query).toContain('times = VALUES(crash_time)');
    // Application text stays in the raw logs, under their own access
    expect(query).not.toContain('message =');
    expect(query).not.toContain('top_frame =');
    expect(query).toContain('release = LAST(crash_release, crash_time)');
    expect(query).toContain('os_version = LAST(crash_os_version, crash_time)');
    expect(query).toContain(
      'sdk_name = LAST(`resource.attributes.telemetry.sdk.name`, crash_time)'
    );
    // The identifier, as the session summaries and the device filter have it; the name to show apart
    expect(query).toContain(
      'device_model = LAST(CASE(TRIM(TO_STRING(`resource.attributes.device.model.identifier`)) IN ("", "null"), NULL, TRIM(TO_STRING(`resource.attributes.device.model.identifier`))), crash_time)'
    );
    expect(query).toContain('device_model_name = LAST(COALESCE(');
    expect(query).toContain('ios_reports = COUNT(*) WHERE');
    expect(query).toContain('javascript_crashes = COUNT(*) WHERE');
  });

  // As the session summaries do, so the network and country filters keep a session and its crashes alike
  it("takes the network and country of each group's session, last seen on its records before the crashes", () => {
    const sessionStats = query.indexOf('| INLINE STATS');
    const crashesOnly = query.indexOf('| WHERE (_index LIKE "logs-*.otel-*"');

    expect(query).toContain(
      'EVAL attribute_rank = CASE(COALESCE(event_name IN ("app.crash", "crash"), FALSE), @timestamp - 100 years, @timestamp)'
    );
    expect(query).toContain('EVAL session_key = TO_LOWER(attributes.session.id)');
    expect(query).toContain('BY resource.attributes.service.name, session_key');
    expect(sessionStats).toBeGreaterThan(-1);
    expect(sessionStats).toBeLessThan(crashesOnly);
    expect(query).toContain('network_type = LAST(attribute_network_connection_type, crash_time)');
    expect(query).toContain('country_iso = LAST(attribute_country_iso, crash_time)');
  });

  // A record with a region and no country is the session's latest geo, so its country is none
  it('times the country by the whole geo group, as the session summary does', () => {
    const from = query.indexOf('seen_geo = CASE(');
    const geoSeen = query.slice(from, query.indexOf('attribute_rank, NULL)', from));

    expect(from).toBeGreaterThan(-1);
    expect(geoSeen).toContain('attributes.client.geo.country_iso_code');
    expect(geoSeen).toContain('attributes.client.geo.region_name');
    expect(geoSeen).toContain('attributes.client.geo.city_name');
  });

  it('reads the stored release and environment, as the source indices have no aliases', () => {
    expect(query).toContain('`resource.attributes.service.version`');
    expect(query).toContain('`resource.attributes.deployment.environment.name`');
    expect(query).not.toContain('`service.version`');
  });

  it('sorts the groups on a key of their service, kind and fingerprint, and pages after one', () => {
    expect(query).toContain(
      'EVAL page_key = CONCAT(`resource.attributes.service.name`, "\\n", kind, "\\n", fingerprint)'
    );
    expect(query).toMatch(/\| SORT page_key\s*\| LIMIT 500$/);
    expect(query).not.toContain('WHERE page_key >');
    expect(mobileCrashGroupSummaryQuery(REBUILD, ['a'], 500, 'rides\ncrash\nf1').query).toContain(
      'WHERE page_key > "rides\\ncrash\\nf1"'
    );
  });

  it('nullifies unmapped fields and limits the rows', () => {
    expect(query).toMatch(/^SET unmapped_fields = "nullify";/i);
    expect(query).toMatch(/\| LIMIT 500$/);
  });
});
