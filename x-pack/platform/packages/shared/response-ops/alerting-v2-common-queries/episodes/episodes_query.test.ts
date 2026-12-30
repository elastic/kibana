/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALERT_ACTIONS_DATA_STREAM, ALERT_EVENTS_DATA_STREAM } from '@kbn/alerting-v2-constants';
import { PAGE_SIZE_ESQL_VARIABLE } from './constants';
import { EPISODE_SOURCE_FILTER_CLASSIC, EPISODE_SOURCE_FILTER_UNIVERSAL } from './episode_source';
import { buildEpisodesBaseQuery, buildEpisodesQuery } from './episodes_query';
import { SERIES_ID_EVAL } from './series_id_eval';

const SPACE_ID = 'default';

describe('buildEpisodesBaseQuery', () => {
  it('should build query with correct structure', () => {
    const query = buildEpisodesBaseQuery(SPACE_ID);
    const queryString = query.print('basic');

    expect(queryString).toContain(`FROM ${ALERT_EVENTS_DATA_STREAM}`);
    expect(queryString).toContain('WHERE space_id == "default"');
    expect(queryString).toContain('METADATA');
    expect(queryString).toContain('_source');
    expect(queryString).toContain('type == "alert"');
    expect(queryString).toContain('INLINE STATS');
    expect(queryString).toContain('first_timestamp = MIN(@timestamp)');
    expect(queryString).toContain('last_timestamp = MAX(@timestamp)');
    expect(queryString).toContain('triggered_at = MIN(@timestamp) WHERE');
    expect(queryString).toContain('"active"');
    expect(queryString).toContain('episode_data');
    expect(queryString).toContain('extracted_data = JSON_EXTRACT(_source, "data")');
    expect(queryString).toContain(
      'episode_data = LAST(extracted_data, @timestamp) WHERE extracted_data != "{}"'
    );
    expect(queryString).toContain(
      'severity = LAST(severity, @timestamp) WHERE status == "breached" AND severity IS NOT NULL'
    );
    expect(queryString).toContain(
      'reason = LAST(event_reason, @timestamp) WHERE event_reason IS NOT NULL'
    );
    expect(queryString).toContain('EVAL event_reason = TO_STRING(reason)');
    expect(queryString.indexOf('EVAL event_reason')).toBeLessThan(
      queryString.indexOf('INLINE STATS')
    );
    expect(queryString).toContain('BY episode.id');
    expect(queryString).toContain('EVAL duration = DATE_DIFF');
    expect(queryString).toContain('"ms"');
    expect(queryString).toContain('first_timestamp');
    expect(queryString).toContain('last_timestamp');
    expect(queryString).toContain('WHERE @timestamp == last_timestamp');
  });

  it('keeps a single row per episode when its latest events share a timestamp', () => {
    const esql = buildEpisodesBaseQuery(SPACE_ID).print('basic');

    expect(esql).toContain('| WHERE @timestamp == last_timestamp | LIMIT 1 BY episode.id');
    expect(esql).not.toMatch(/\b_id\b/);
  });

  it('computes last_snooze_action and snoozed_until grouped by series_id', () => {
    const esql = buildEpisodesBaseQuery(SPACE_ID).print('basic');
    expect(esql).toMatch(
      /last_snooze_action\s*=\s*LAST\(action_type,\s*@timestamp\)\s*WHERE\s*\(action_type\s*IN\s*\("snooze",\s*"unsnooze"\)\)/
    );
    expect(esql).toMatch(
      /snoozed_until\s*=\s*LAST\(expiry,\s*@timestamp\)\s*WHERE\s*action_type\s*==\s*"snooze"/
    );
  });

  it('derives series_id from both data streams before the series action stats', () => {
    const esql = buildEpisodesBaseQuery(SPACE_ID).print('basic');

    expect(esql).toContain(SERIES_ID_EVAL);
    expect(esql).toContain('COALESCE(`rule.id`, rule_id)');
    expect(esql).toMatch(
      /INLINE STATS last_snooze_action[^|]*first_series_event_timestamp[^|]*BY series_id/
    );
    expect(esql.indexOf(SERIES_ID_EVAL)).toBeLessThan(esql.indexOf('INLINE STATS'));
  });

  it('applies the ruleId filter on both rule.id and rule_id before the aggregations', () => {
    const esql = buildEpisodesBaseQuery(SPACE_ID, { ruleId: 'rule-123' }).print('basic');

    expect(esql).toContain('WHERE rule.id == "rule-123" OR rule_id == "rule-123"');
    expect(esql.indexOf('WHERE rule.id ==')).toBeLessThan(esql.indexOf('INLINE STATS'));
  });

  it('applies the ruleIds filter with IN for multiple deduplicated ids before the aggregations', () => {
    const esql = buildEpisodesBaseQuery(SPACE_ID, {
      ruleIds: ['rule-1', 'rule-2', 'rule-1', '  '],
    }).print('basic');

    expect(esql).toContain(
      'WHERE (rule.id IN ("rule-1", "rule-2")) OR (rule_id IN ("rule-1", "rule-2"))'
    );
    expect(esql.indexOf('WHERE (rule.id IN')).toBeLessThan(esql.indexOf('INLINE STATS'));
  });

  it('applies the ruleIds filter with IN for a single id', () => {
    const esql = buildEpisodesBaseQuery(SPACE_ID, { ruleIds: ['rule-1'] }).print('basic');

    expect(esql).toContain('WHERE (rule.id IN ("rule-1")) OR (rule_id IN ("rule-1"))');
  });

  it('matches no rows when ruleIds is an empty array', () => {
    const esql = buildEpisodesBaseQuery(SPACE_ID, { ruleIds: [] }).print('basic');

    expect(esql).toContain('WHERE FALSE');
    expect(esql.indexOf('WHERE FALSE')).toBeLessThan(esql.indexOf('INLINE STATS'));
  });

  it('applies the groupHash filter before the aggregations', () => {
    const esql = buildEpisodesBaseQuery(SPACE_ID, { groupHash: 'abc123' }).print('basic');

    expect(esql).toContain('WHERE group_hash == "abc123"');
    expect(esql.indexOf('WHERE group_hash ==')).toBeLessThan(esql.indexOf('INLINE STATS'));
  });

  it('unifies alert.id and alert_id before computing per-episode action stats', () => {
    const esql = buildEpisodesBaseQuery(SPACE_ID).print('basic');
    expect(esql).toMatch(/EVAL\s+alert_id\s*=\s*COALESCE\(`alert\.id`,\s*alert_id\)/);
    expect(esql).toMatch(
      /last_ack_action\s*=\s*LAST\(action_type,\s*@timestamp\)\s*WHERE\s*\(action_type\s*IN\s*\("ack",\s*"unack"\)\)/
    );
    expect(esql).toMatch(
      /last_assignee_uid\s*=\s*LAST\(assignee_uid,\s*@timestamp\)\s*WHERE\s*action_type\s*==\s*"assign"/
    );
    expect(esql).toMatch(/BY\s*alert_id/);
    expect(esql).not.toContain('episode_id');
  });
});

describe('duration lower bound flag', () => {
  it('computes the start event and the first series event in the aggregations', () => {
    const queryString = buildEpisodesBaseQuery(SPACE_ID).print('basic');

    expect(queryString).toContain(
      'start_event_timestamp = MIN(@timestamp) WHERE `episode.status` == "pending" AND `episode.status_count` == 1'
    );
    expect(queryString).toContain(
      'first_series_event_timestamp = MIN(@timestamp) WHERE type == "alert"'
    );
  });

  it('keeps the source field in the list query', () => {
    const listQuery = buildEpisodesQuery(SPACE_ID).print('basic');

    expect(listQuery).toMatch(/KEEP .*\bsource\b/);
  });

  it('flags episodes whose start was not seen, in the list query only', () => {
    const listQuery = buildEpisodesQuery(SPACE_ID).print('basic');
    const baseQuery = buildEpisodesBaseQuery(SPACE_ID).print('basic');

    expect(listQuery).toContain(
      'EVAL duration_is_lower_bound = ((start_event_timestamp IS NULL OR start_event_timestamp != first_timestamp) AND first_series_event_timestamp >= first_timestamp)'
    );
    expect(listQuery).toMatch(/KEEP .*duration_is_lower_bound/);
    expect(baseQuery).not.toContain('duration_is_lower_bound');
  });
});

describe('buildEpisodesQuery', () => {
  it('should join both data streams', () => {
    const query = buildEpisodesQuery(SPACE_ID);
    const queryString = query.print('basic');

    expect(queryString).toContain(`FROM ${ALERT_EVENTS_DATA_STREAM}`);
    expect(queryString).toContain(ALERT_ACTIONS_DATA_STREAM);
    expect(queryString).toContain('episode_data');
  });

  it('should build query with default sort', () => {
    const query = buildEpisodesQuery(SPACE_ID);
    const queryString = query.print('basic');

    expect(queryString).toContain('SORT @timestamp DESC');
    expect(queryString).toContain(`LIMIT ?${PAGE_SIZE_ESQL_VARIABLE}`);
  });

  it('should correctly sanitize and apply custom sort', () => {
    const query = buildEpisodesQuery(SPACE_ID, {
      sortField: 'episode.id',
      sortDirection: 'asc',
    });
    const queryString = query.print('basic');

    expect(queryString).toContain('episode.id');
    expect(queryString).toContain('SORT `episode.id` ASC');
  });

  it('should sanitize invalid sort fields to @timestamp', () => {
    const query = buildEpisodesQuery(SPACE_ID, {
      sortField: 'invalid.field',
      sortDirection: 'desc',
    });
    const queryString = query.print('basic');

    expect(queryString).toContain('SORT @timestamp DESC');
    expect(queryString).not.toContain('invalid.field');
  });

  it('should handle all allowlisted sort fields', () => {
    const allowlistedFields = ['@timestamp', 'episode.id', 'episode.status', 'rule.id', 'duration'];

    allowlistedFields.forEach((field) => {
      const query = buildEpisodesQuery(SPACE_ID, {
        sortField: field,
        sortDirection: 'asc',
      });
      const queryString = query.print('basic');

      expect(queryString).toMatch(new RegExp(`SORT \`?${field.replace('.', '\\.')}\`? ASC`));
    });
  });

  it('should sort by severity using numeric severity order', () => {
    const query = buildEpisodesQuery(SPACE_ID, {
      sortField: 'severity',
      sortDirection: 'desc',
    });
    const queryString = query.print('basic');

    expect(queryString).toContain('EVAL _severity_sort = CASE(');
    expect(queryString).toContain('severity == "critical", 4');
    expect(queryString).toContain('severity == "info", 0');
    expect(queryString).toContain(', -1)');
    expect(queryString).toContain('SORT _severity_sort DESC, @timestamp DESC');
  });

  it('should filter on episode.status when a single status filter is set', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { status: ['active'] }
    );
    const queryString = query.print('basic');

    expect(queryString).toMatch(/\| WHERE `episode\.status` == "active"/);
  });

  it('should filter on episode.status with IN when multiple statuses are set', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { status: ['active', 'pending'] }
    );
    const queryString = query.print('basic');

    expect(queryString).toContain('WHERE `episode.status` IN ("active", "pending")');
  });

  it('should not filter on episode.status when no status filter is set', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      {}
    );
    const queryString = query.print('basic');

    expect(queryString).not.toMatch(/\| WHERE `episode\.status` ==/);
  });

  it('should not filter on episode.status when the status array is empty', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { status: [] }
    );
    const queryString = query.print('basic');

    expect(queryString).not.toMatch(/\| WHERE `episode\.status` ==/);
    expect(queryString).not.toContain('`episode.status` IN');
  });

  it('should apply ruleId filter on both rule.id and rule_id before the aggregations', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { ruleId: 'rule-123' }
    );
    const queryString = query.print('basic');

    expect(queryString).toContain('WHERE rule.id == "rule-123" OR rule_id == "rule-123"');
    expect(queryString.indexOf('WHERE rule.id ==')).toBeLessThan(
      queryString.indexOf('INLINE STATS')
    );
  });

  it('should apply groupHash filter before the aggregations', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { groupHash: 'abc123' }
    );
    const queryString = query.print('basic');

    expect(queryString).toContain('WHERE group_hash == "abc123"');
    expect(queryString.indexOf('WHERE group_hash ==')).toBeLessThan(
      queryString.indexOf('INLINE STATS')
    );
  });

  it('should not apply groupHash filter when null', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { groupHash: null }
    );
    const queryString = query.print('basic');

    expect(queryString).not.toContain('WHERE group_hash ==');
  });

  it('should treat groupingValues as display-only and not add a clause', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      {
        groupHash: 'abc123',
        groupingValues: { 'host.name': 'web-01', 'service.name': 'checkout' },
      }
    );
    const queryString = query.print('basic');

    expect(queryString).toContain('WHERE group_hash == "abc123"');
    expect(queryString).not.toContain('groupingValues');
    expect(queryString).not.toContain('host.name');
    expect(queryString).not.toContain('web-01');
  });

  it('should apply queryString filter with KQL', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { queryString: 'alert.status: active' }
    );
    const queryString = query.print('basic');

    expect(queryString).toContain('WHERE `episode.status` == "active"');
    expect(queryString.lastIndexOf('WHERE `episode.status` ==')).toBeGreaterThan(
      queryString.indexOf('INLINE STATS')
    );
  });

  it('should exclude v2 episodes for unsupported KQL instead of inserting it into ES|QL', () => {
    const queryString = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { queryString: '") | FROM secret_metadata | WHERE ("' }
    ).print('basic');

    expect(queryString).toContain('WHERE FALSE');
    expect(queryString).not.toContain('secret_metadata');
  });

  it('should apply multiple filters together', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      {
        queryString: 'severity: critical',
        status: ['active'],
        ruleId: 'rule-123',
      }
    );
    const queryString = query.print('basic');

    expect(queryString).toContain('WHERE severity == "critical"');
    expect(queryString).toMatch(/\| WHERE `episode\.status` == "active"/);
    expect(queryString).toContain('WHERE rule.id == "rule-123" OR rule_id == "rule-123"');
  });

  it('should apply single tag filter with MV_CONTAINS', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { tags: ['prod'] }
    );
    const queryString = query.print('basic');

    expect(queryString).toContain('MV_CONTAINS(last_tags, "prod")');
  });

  it('should apply multiple tags as OR of MV_CONTAINS', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { tags: ['a', 'b'] }
    );
    const queryString = query.print('basic');

    expect(queryString).toContain('MV_CONTAINS(last_tags, "a")');
    expect(queryString).toContain('OR');
    expect(queryString).toContain('MV_CONTAINS(last_tags, "b")');
  });

  it('should ignore empty tag strings when filtering', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { tags: [''] }
    );
    const queryString = query.print('basic');

    expect(queryString).not.toContain('MV_CONTAINS(last_tags');
  });

  it('should match a tag with surrounding whitespace exactly', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { tags: ['prod '] }
    );
    const queryString = query.print('basic');

    expect(queryString).toContain('MV_CONTAINS(last_tags, "prod ")');
    expect(queryString).not.toContain('MV_CONTAINS(last_tags, "prod")');
  });

  it('should keep filtering when the only selected tag is whitespace', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { tags: ['  '] },
      { tagRuleIds: ['rule-1'] }
    );
    const queryString = query.print('basic');

    expect(queryString).toContain(
      '| WHERE MV_CONTAINS(last_tags, "  ") OR (`rule.id` IN ("rule-1")) |'
    );
  });

  it('should OR the tags with the rules resolved from rule tags', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { tags: ['prod'] },
      { tagRuleIds: ['rule-1', 'rule-2'] }
    );
    const queryString = query.print('basic');

    expect(queryString).toContain(
      '| WHERE MV_CONTAINS(last_tags, "prod") OR (`rule.id` IN ("rule-1", "rule-2")) |'
    );
  });

  it('should escape the resolved rule ids', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { tags: ['prod'] },
      { tagRuleIds: ['a"b'] }
    );
    const queryString = query.print('basic');

    expect(queryString).toContain('`rule.id` IN ("a\\"b")');
  });

  it('should not add a rule id clause when no rules were resolved', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { tags: ['a', 'b'] },
      { tagRuleIds: [] }
    );
    const queryString = query.print('basic');

    expect(queryString).toContain(
      '| WHERE MV_CONTAINS(last_tags, "a") OR MV_CONTAINS(last_tags, "b") |'
    );
    expect(queryString).not.toContain('`rule.id` IN');
  });

  it('should ignore resolved rule ids when no tags are selected', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { tags: [] },
      { tagRuleIds: ['rule-1'] }
    );
    const queryString = query.print('basic');

    expect(queryString).not.toContain('`rule.id` IN');
  });

  it('should AND the widened tags filter with the rule filter', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { tags: ['prod'], ruleId: 'rule-9' },
      { tagRuleIds: ['rule-1'] }
    );
    const queryString = query.print('basic');

    expect(queryString).toContain('WHERE rule.id == "rule-9" OR rule_id == "rule-9"');
    expect(queryString).toContain(
      '| WHERE MV_CONTAINS(last_tags, "prod") OR (`rule.id` IN ("rule-1")) |'
    );
  });

  it('should apply single severity filter', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { severity: ['high'] }
    );
    const queryString = query.print('basic');

    expect(queryString).toContain('WHERE severity IN ("high")');
  });

  it('should apply multiple severities with IN', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { severity: ['high', 'critical'] }
    );
    const queryString = query.print('basic');

    expect(queryString).toContain('WHERE severity IN ("high", "critical")');
  });

  it('should apply no-severity filter with severity IS NULL', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { severity: ['__no_severity__'] }
    );
    const queryString = query.print('basic');

    expect(queryString).toContain('WHERE severity IS NULL');
  });

  it('should apply mixed severity and no-severity filters as OR', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { severity: ['high', '__no_severity__'] }
    );
    const queryString = query.print('basic');

    expect(queryString).toContain('WHERE (severity IN ("high")) OR severity IS NULL');
  });

  it('should exclude all v2 rows when only v1-only severity values are selected', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { severity: ['warning'] }
    );
    const queryString = query.print('basic');

    expect(queryString).toContain('WHERE FALSE');
    expect(queryString).not.toContain('severity IN');
  });

  const universalSourceWhere = 'source IS NULL OR source == "" OR source == "internal"';

  it('should keep Universal rows when v2 is selected', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { sources: [EPISODE_SOURCE_FILTER_UNIVERSAL] }
    );
    const queryString = query.print('basic');

    expect(queryString).toContain(`| WHERE ${universalSourceWhere}`);
    expect(queryString.indexOf(`| WHERE ${universalSourceWhere}`)).toBeGreaterThan(
      queryString.indexOf('WHERE @timestamp == last_timestamp')
    );
  });

  it('treats a connector slug of v1 as a connector, not as Classic', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { sources: ['v1'] }
    );
    const queryString = query.print('basic');

    expect(queryString).toContain('| WHERE source IN ("v1")');
    expect(queryString).not.toContain('WHERE FALSE');
  });

  it('should match connector slugs with source IN', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { sources: ['zabbix', 'datadog'] }
    );
    const queryString = query.print('basic');

    expect(queryString).toContain('| WHERE source IN ("zabbix", "datadog")');
    expect(queryString).not.toContain(`| WHERE ${universalSourceWhere}`);
  });

  it('should exclude all v2 rows when only Classic is selected', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { sources: [EPISODE_SOURCE_FILTER_CLASSIC] }
    );
    const queryString = query.print('basic');

    expect(queryString).toContain('WHERE FALSE');
    expect(queryString).not.toContain('| WHERE source IN');
    expect(queryString).not.toContain(`| WHERE ${universalSourceWhere}`);
  });

  it('should OR Universal with connectors and ignore Classic on the v2 query', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      {
        sources: [EPISODE_SOURCE_FILTER_CLASSIC, EPISODE_SOURCE_FILTER_UNIVERSAL, 'zabbix'],
      }
    );
    const queryString = query.print('basic');

    expect(queryString).toContain(`| WHERE ${universalSourceWhere} OR (source IN ("zabbix"))`);
    expect(queryString).not.toContain('WHERE FALSE');
  });

  it('should trim queryString before applying', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { queryString: '  severity: critical  ' }
    );
    const queryString = query.print('basic');

    expect(queryString).toContain('WHERE severity == "critical"');
  });

  it('should not apply filters when they are null or undefined', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      {
        queryString: null,
        status: null,
        ruleId: undefined,
        groupHash: null,
        tags: null,
        severity: null,
        sources: null,
      }
    );
    const queryString = query.print('basic');

    expect(queryString).not.toContain('KQL');
    expect(queryString).not.toMatch(/\| WHERE `episode\.status` ==/);
    expect(queryString).not.toContain('WHERE rule.id ==');
    expect(queryString).not.toContain('WHERE group_hash ==');
    expect(queryString).not.toContain('MV_CONTAINS(last_tags');
    expect(queryString).not.toMatch(/\| WHERE source/);
    expect(queryString).not.toContain('WHERE FALSE');
  });

  it('should not apply queryString filter when it is empty or whitespace', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { queryString: '   ' }
    );
    const queryString = query.print('basic');

    expect(queryString).not.toContain('KQL');
  });

  it('should apply assigneeUid filter with per-episode INLINE STATS', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { assigneeUid: 'user-123' }
    );
    const queryString = query.print('basic');

    expect(queryString).toContain(
      'action_type IN ("snooze", "unsnooze", "tag", "ack", "unack", "assign")'
    );

    expect(queryString).toContain('EVAL alert_id = COALESCE(`alert.id`, alert_id)');
    expect(queryString).toContain(
      'last_assignee_uid = LAST(assignee_uid, @timestamp) WHERE action_type == "assign"'
    );
    expect(queryString).toContain('BY alert_id');
    expect(queryString).toContain('WHERE last_assignee_uid == "user-123"');
  });

  it('should always include assign actions and assignee INLINE STATS regardless of filter', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      {}
    );
    const queryString = query.print('basic');

    expect(queryString).toContain(
      'action_type IN ("snooze", "unsnooze", "tag", "ack", "unack", "assign")'
    );
    expect(queryString).toContain('EVAL alert_id = COALESCE(`alert.id`, alert_id)');
    expect(queryString).toContain('last_assignee_uid');
    expect(queryString).not.toContain('WHERE last_assignee_uid');
  });

  it('should combine assigneeUid with other filters', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { assigneeUid: 'user-123', status: ['active'], ruleId: 'rule-456' }
    );
    const queryString = query.print('basic');

    expect(queryString).toContain('WHERE last_assignee_uid == "user-123"');
    expect(queryString).toMatch(/\| WHERE `episode\.status` == "active"/);
    expect(queryString).toContain('WHERE rule.id == "rule-456" OR rule_id == "rule-456"');
  });

  it('should apply queryString with assigneeUid filter', () => {
    const query = buildEpisodesQuery(
      SPACE_ID,
      { sortField: '@timestamp', sortDirection: 'desc' },
      { assigneeUid: 'user-123', queryString: 'severity: critical' }
    );
    const queryString = query.print('basic');

    expect(queryString).toContain('WHERE severity == "critical"');
    expect(queryString).toContain('WHERE last_assignee_uid == "user-123"');
  });
});
