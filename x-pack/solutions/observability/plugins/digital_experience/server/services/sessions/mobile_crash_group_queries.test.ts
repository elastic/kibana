/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mobileCrashGroupSummaryQuery } from './mobile_crash_group_queries';

const REBUILD = { changedTo: '2026-11-10T10:01:00.000Z', rebuildFrom: '2026-11-09T10:00:00.000Z' };

describe('mobileCrashGroupSummaryQuery', () => {
  const { query, params, filter } = mobileCrashGroupSummaryQuery(REBUILD, ['Abc-1', 'def'], 500);

  it('reads the on-time mobile events of the batch’s sessions in the rebuild window', () => {
    // Crashes and freezes are log records, so the traces are never read
    expect(query).toContain('FROM logs-*.otel-*');
    expect(query).not.toContain('traces-*.otel-*');
    expect(query).not.toContain('METADATA');
    expect(query).toContain('@timestamp >= ?rebuild_from AND @timestamp < ?changed_to');
    expect(query).toContain(
      '`resource.attributes.telemetry.distro.name` == "elastic" AND (`resource.attributes.os.name` IN ("Android", "iOS", "iPadOS"))'
    );
    expect(query).toContain(
      'NOT COALESCE((event_name IN ("app.crash", "crash")) AND TO_DATETIME(observed_timestamp) + 24 hours < @timestamp'
    );
    expect(params).toEqual([
      { rebuild_from: REBUILD.rebuildFrom },
      { changed_to: REBUILD.changedTo },
    ]);
  });

  it('expands each session id to its lowercase and uppercase in a terms filter, as the keys are lowercased', () => {
    expect(filter).toEqual({
      terms: { 'attributes.session.id': ['Abc-1', 'abc-1', 'ABC-1', 'def', 'DEF'] },
    });
    expect(query).not.toContain('Abc-1');
    expect(query).not.toContain('attributes.session.id IN');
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
      'BY service = `resource.attributes.service.name`, session = TO_LOWER(`attributes.session.id`), fingerprint, kind, page_key'
    );
    expect(query).not.toContain('kind = LAST(');
  });

  it('summarizes each group by its latest crash, with the release and OS that crashed', () => {
    expect(query).toContain('count = COUNT(*)');
    expect(query).toContain('first_time = MIN(crash_time), last_time = MAX(crash_time)');
    // Every crash's time, so a range counts only the crashes in it
    expect(query).toContain('times = VALUES(crash_time)');
    // The screens the crashes happened on, as sent, so they match the screens the sessions hold
    expect(query).toContain('screen_names = VALUES(`attributes.app.screen.name`)');
    // Application text stays in the raw logs, under their own access
    expect(query).not.toContain('message =');
    expect(query).not.toContain('top_frame =');
    expect(query).toContain('release = LAST(crash_release, crash_time)');
    expect(query).toContain('os_version = LAST(crash_os_version, crash_time)');
    expect(query).not.toContain('telemetry.sdk.name');
    // The identifier, as the session summaries and the device filter have it; the name to show apart
    expect(query).toContain(
      'device_model = LAST(CASE(TRIM(TO_STRING(`resource.attributes.device.model.identifier`)) IN ("", "null"), NULL, TRIM(TO_STRING(`resource.attributes.device.model.identifier`))), crash_time)'
    );
    expect(query).toContain('device_model_name = LAST(COALESCE(');
    expect(query).toContain('ios_reports = COUNT(*) WHERE');
    expect(query).toContain('javascript_crashes = COUNT(*) WHERE');
  });

  // As the session summaries clean them, so the same release or OS filter keeps both
  it('cleans the release, OS name and OS version as the session summaries do', () => {
    expect(query).toContain(
      'crash_release = COALESCE(CASE(TRIM(TO_STRING(crash_release)) IN ("", "null"), NULL, TRIM(TO_STRING(crash_release))), CASE(TRIM(TO_STRING(`resource.attributes.service.version`)) IN ("", "null"), NULL'
    );
    expect(query).toContain(
      'crash_os_version = COALESCE(CASE(TRIM(TO_STRING(crash_os_version)) IN ("", "null"), NULL, TRIM(TO_STRING(crash_os_version))), CASE(TRIM(TO_STRING(`resource.attributes.os.version`)) IN ("", "null"), NULL'
    );
    expect(query).toContain(
      'os_name = LAST(CASE(TRIM(TO_STRING(`resource.attributes.os.name`)) IN ("", "null"), NULL, TRIM(TO_STRING(`resource.attributes.os.name`))), crash_time)'
    );
  });

  // The session's, from its summary row of the same batch
  it('reads no network or country', () => {
    expect(query).not.toContain('INLINE STATS');
    expect(query).not.toContain('network_type');
    expect(query).not.toContain('country_iso');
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
