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
      'WHERE (event_name IN ("app.crash", "crash")) OR (TO_STRING(`attributes.elastic.error.kind`) IN ("anr", "hang"))'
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
      'BY service = `resource.attributes.service.name`, session = TO_LOWER(`attributes.session.id`), fingerprint, kind'
    );
    expect(query).toMatch(/fingerprint, kind\s*\|\s*LIMIT 500$/);
    expect(query).not.toContain('kind = LAST(');
  });

  it('summarizes each group by its latest crash, with the release and OS that crashed', () => {
    expect(query).toContain('count = COUNT(*)');
    expect(query).toContain('first_time = MIN(crash_time), last_time = MAX(crash_time)');
    expect(query).toContain('release = LAST(crash_release, crash_time)');
    expect(query).toContain('os_version = LAST(crash_os_version, crash_time)');
    expect(query).toContain('sdk_name = LAST(`resource.attributes.telemetry.sdk.name`, crash_time)');
    expect(query).toContain('device_model = LAST(COALESCE(');
    expect(query).toContain('ios_reports = COUNT(*) WHERE');
    expect(query).toContain('javascript_crashes = COUNT(*) WHERE');
  });

  it('reads the stored release and environment, as the source indices have no aliases', () => {
    expect(query).toContain('`resource.attributes.service.version`');
    expect(query).toContain('`resource.attributes.deployment.environment.name`');
    expect(query).not.toContain('`service.version`');
  });

  it('nullifies unmapped fields and limits the rows', () => {
    expect(query).toMatch(/^SET unmapped_fields = "nullify";/i);
    expect(query).toMatch(/\| LIMIT 500$/);
  });
});
