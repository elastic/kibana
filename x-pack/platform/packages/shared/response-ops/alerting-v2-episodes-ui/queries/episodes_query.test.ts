/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EPISODE_SOURCE_FILTER_UNIVERSAL } from '@kbn/alerting-v2-common-queries';
import {
  buildEpisodesKpisQuery,
  buildEpisodesHistogramQuery,
  isSourceEpisode,
  type AlertEpisode,
} from './episodes_query';

describe('buildEpisodesKpisQuery', () => {
  const SPACE = 'default';
  const UID = 'user-abc-123';

  it('produces a STATS command with all six KPI aggregations', () => {
    const output = buildEpisodesKpisQuery(SPACE, UID);
    expect(output).toContain('STATS');
    expect(output).toContain('alerts_count');
    expect(output).toContain('firing_rules');
    expect(output).toContain('assigned_to_me');
    expect(output).toContain('unassigned');
    expect(output).toContain('acknowledged');
    expect(output).toContain('snoozed');
  });

  it('uses COUNT(*) for alerts_count to capture all matching episodes', () => {
    const output = buildEpisodesKpisQuery(SPACE, UID);
    expect(output).toMatch(/alerts_count\s*=\s*COUNT\(\*\)/);
  });

  it('uses COUNT_DISTINCT over a nullable rule.id column for firing_rules', () => {
    const output = buildEpisodesKpisQuery(SPACE, UID);
    expect(output).toMatch(/COUNT_DISTINCT\(_active_rule_id\)/);
  });

  it('embeds the currentUserUid in the assigned_to_me EVAL', () => {
    const output = buildEpisodesKpisQuery(SPACE, UID);
    expect(output).toContain(UID);
    expect(output).toMatch(/SUM\(_assigned_to_me\)/);
  });

  it('sets assigned_to_me to a constant 0 when no currentUserUid is provided', () => {
    const output = buildEpisodesKpisQuery(SPACE, undefined);
    expect(output).toContain('EVAL _assigned_to_me = 0');
    expect(output).not.toContain('last_assignee_uid ==');
    expect(output).toMatch(/SUM\(_assigned_to_me\)/);
  });

  it('uses IS NULL check for unassigned', () => {
    const output = buildEpisodesKpisQuery(SPACE, UID);
    expect(output).toContain('last_assignee_uid IS NULL');
  });

  it('checks last_ack_action for acknowledged', () => {
    const output = buildEpisodesKpisQuery(SPACE, UID);
    expect(output).toContain('last_ack_action == "ack"');
  });

  it('counts indefinitely snoozed episodes (snoozed_until IS NULL) as snoozed', () => {
    const output = buildEpisodesKpisQuery(SPACE, UID);
    expect(output).toContain('last_snooze_action == "snooze"');
    expect(output).toContain('snoozed_until IS NULL');
  });

  it('excludes expired snoozes (snoozed_until in the past) from the snoozed count', () => {
    const output = buildEpisodesKpisQuery(SPACE, UID);
    expect(output).toContain('TO_DATETIME(snoozed_until) > NOW()');
  });

  it('applies queryString filter when provided', () => {
    const output = buildEpisodesKpisQuery(SPACE, UID, { queryString: 'severity: critical' });
    expect(output).toContain('| WHERE severity == "critical"');
  });

  it('does not include SORT or LIMIT', () => {
    const output = buildEpisodesKpisQuery(SPACE, UID);
    expect(output.toUpperCase()).not.toContain('SORT');
    // `LIMIT 1 BY` only keeps one row per episode, it doesn't cap the counts
    expect(output).not.toMatch(/LIMIT \d+(?! BY)/i);
  });

  it('applies status filter when provided', () => {
    const output = buildEpisodesKpisQuery(SPACE, UID, { status: ['active'] });
    expect(output).toMatch(/\| WHERE `episode\.status` == "active"/);
  });

  it('applies ruleId filter on both rule.id and rule_id before the aggregations', () => {
    const output = buildEpisodesKpisQuery(SPACE, UID, { ruleId: 'rule-xyz' });
    expect(output).toContain('WHERE rule.id == "rule-xyz" OR rule_id == "rule-xyz"');
    expect(output.indexOf('WHERE rule.id ==')).toBeLessThan(output.indexOf('INLINE STATS'));
  });

  it('applies groupHash filter before the aggregations', () => {
    const output = buildEpisodesKpisQuery(SPACE, UID, { groupHash: 'abc123' });
    expect(output).toContain('WHERE group_hash == "abc123"');
    expect(output.indexOf('WHERE group_hash ==')).toBeLessThan(output.indexOf('INLINE STATS'));
  });

  it('applies the source filter after the aggregations', () => {
    const output = buildEpisodesKpisQuery(SPACE, UID, {
      sources: [EPISODE_SOURCE_FILTER_UNIVERSAL],
    });
    expect(output).toContain('| WHERE source IS NULL OR source == "" OR source == "internal"');
    expect(output.indexOf('| WHERE source IS NULL')).toBeGreaterThan(
      output.indexOf('WHERE @timestamp == last_timestamp')
    );
  });

  it('widens the tags filter with the resolved rule ids', () => {
    const output = buildEpisodesKpisQuery(
      SPACE,
      UID,
      { tags: ['prod'] },
      { tagRuleIds: ['rule-1', 'rule-2'] }
    );
    expect(output).toContain(
      'MV_CONTAINS(last_tags, "prod") OR (`rule.id` IN ("rule-1", "rule-2"))'
    );
  });
});

describe('buildEpisodesHistogramQuery', () => {
  it('includes first_timestamp, last_timestamp, and episode.status in KEEP', () => {
    const output = buildEpisodesHistogramQuery('default').print('basic');
    expect(output).toMatch(/first_timestamp/);
    expect(output).toMatch(/last_timestamp/);
    expect(output).toMatch(/episode\.status/);
  });

  it('includes LIMIT 10000', () => {
    const output = buildEpisodesHistogramQuery('default').print('basic');
    expect(output).toContain('10000');
  });

  it('does not include a SORT command', () => {
    const output = buildEpisodesHistogramQuery('default').print('basic');
    expect(output.toUpperCase()).not.toContain('SORT');
  });

  it('includes the breakdown field in the output when provided', () => {
    const output = buildEpisodesHistogramQuery('default', undefined, 'rule.id').print('basic');
    expect(output).toMatch(/rule\.id/);
  });

  it('includes the status filter when filterState.status is provided', () => {
    const output = buildEpisodesHistogramQuery('default', { status: ['active'] }).print('basic');
    expect(output).toMatch(/\| WHERE `episode\.status` == "active"/);
  });

  it('includes the ruleId filter on both rule.id and rule_id before the aggregations', () => {
    const output = buildEpisodesHistogramQuery('default', { ruleId: 'rule-abc' }).print('basic');
    expect(output).toContain('WHERE rule.id == "rule-abc" OR rule_id == "rule-abc"');
    expect(output.indexOf('WHERE rule.id ==')).toBeLessThan(output.indexOf('INLINE STATS'));
  });

  it('includes the groupHash filter before the aggregations', () => {
    const output = buildEpisodesHistogramQuery('default', { groupHash: 'abc123' }).print('basic');
    expect(output).toContain('WHERE group_hash == "abc123"');
    expect(output.indexOf('WHERE group_hash ==')).toBeLessThan(output.indexOf('INLINE STATS'));
  });

  it('includes the tags filter when filterState.tags is provided', () => {
    const output = buildEpisodesHistogramQuery('default', { tags: ['critical', 'prod'] }).print(
      'basic'
    );
    expect(output).toMatch(/critical/);
    expect(output).toMatch(/prod/);
  });

  it('widens the tags filter with the resolved rule ids', () => {
    const output = buildEpisodesHistogramQuery('default', { tags: ['prod'] }, undefined, {
      tagRuleIds: ['rule-1'],
    }).print('basic');
    expect(output).toContain('MV_CONTAINS(last_tags, "prod") OR (`rule.id` IN ("rule-1"))');
  });

  it('includes the assigneeUid filter when filterState.assigneeUid is provided', () => {
    const output = buildEpisodesHistogramQuery('default', { assigneeUid: 'user-xyz' }).print(
      'basic'
    );
    expect(output).toContain('user-xyz');
  });

  it('includes the source filter after the aggregations', () => {
    const output = buildEpisodesHistogramQuery('default', { sources: ['zabbix'] }).print('basic');
    expect(output).toContain('| WHERE source IN ("zabbix")');
    expect(output.indexOf('| WHERE source IN')).toBeGreaterThan(
      output.indexOf('WHERE @timestamp == last_timestamp')
    );
  });
});

describe('isSourceEpisode', () => {
  const nativeEpisode = { 'episode.id': 'ep-1' } as AlertEpisode;

  it('is true when source_id is set', () => {
    expect(isSourceEpisode({ ...nativeEpisode, source_id: 'classic-alerts' })).toBe(true);
  });

  it('is false for native v2 episodes', () => {
    expect(isSourceEpisode(nativeEpisode)).toBe(false);
  });
});
