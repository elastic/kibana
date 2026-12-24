/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALERT_FLAPPING, ALERT_MAINTENANCE_WINDOW_IDS } from '@kbn/rule-data-utils';
import { ALERT_EPISODE_STATUS } from '@kbn/alerting-v2-schemas';
import {
  mapClassicAlertToEpisode,
  mapClassicStatusToEpisodeStatus,
  type ClassicAlertActionContext,
} from './map_alert';

const TEST_INDEX = '.internal.alerts-observability.logs.alerts-default-000001';

describe('mapClassicStatusToEpisodeStatus', () => {
  it('maps "active" to the active episode status', () => {
    expect(mapClassicStatusToEpisodeStatus('active')).toBe(ALERT_EPISODE_STATUS.ACTIVE);
  });

  it('maps "recovered" to inactive', () => {
    expect(mapClassicStatusToEpisodeStatus('recovered')).toBe(ALERT_EPISODE_STATUS.INACTIVE);
  });

  it('maps "untracked" to inactive', () => {
    expect(mapClassicStatusToEpisodeStatus('untracked')).toBe(ALERT_EPISODE_STATUS.INACTIVE);
  });

  it('maps undefined to inactive', () => {
    expect(mapClassicStatusToEpisodeStatus(undefined)).toBe(ALERT_EPISODE_STATUS.INACTIVE);
  });
});

describe('mapClassicAlertToEpisode', () => {
  const baseSource = {
    'kibana.alert.uuid': 'alert-uuid-1',
    'kibana.alert.instance.id': 'instance-1',
    'kibana.alert.start': '2024-01-01T00:00:00.000Z',
    '@timestamp': '2024-01-01T01:00:00.000Z',
    'kibana.alert.end': '2024-01-01T02:00:00.000Z',
    'kibana.alert.status': 'active',
    'kibana.alert.rule.uuid': 'rule-uuid-1',
    'kibana.alert.rule.name': 'My Rule',
    'kibana.alert.rule.category': 'Test',
    'kibana.alert.rule.rule_type_id': 'apm.error_rate',
    'kibana.alert.workflow_tags': ['tag-a', 'tag-b'],
    'kibana.alert.workflow_status': 'open',
    'kibana.alert.duration.us': 7_200_000_000,
    'kibana.alert.severity': 'critical',
    'kibana.alert.case_ids': ['case-1', 'case-2'],
    'kibana.alert.reason': 'CPU usage is 95%, above the threshold of 90%',
  };

  it('maps all fields correctly', () => {
    const episode = mapClassicAlertToEpisode(baseSource, TEST_INDEX);

    expect(episode).toMatchObject({
      '@timestamp': '2024-01-01T01:00:00.000Z',
      'episode.id': 'alert-uuid-1',
      'episode.status': ALERT_EPISODE_STATUS.ACTIVE,
      'rule.id': 'rule-uuid-1',
      'rule.name': 'My Rule',
      group_hash: 'alert-uuid-1',
      first_timestamp: '2024-01-01T00:00:00.000Z',
      last_timestamp: '2024-01-01T02:00:00.000Z',
      duration: 7_200_000,
      triggered_at: '2024-01-01T00:00:00.000Z',
      last_tags: ['tag-a', 'tag-b'],
      severity: 'critical',
      rule_category: 'Test',
      reason: 'CPU usage is 95%, above the threshold of 90%',
      supports_actions: false,
      supports_timeline: false,
    });
  });

  it('sets capability flags to false for classic alerts', () => {
    const episode = mapClassicAlertToEpisode(baseSource, TEST_INDEX);
    expect(episode.supports_actions).toBe(false);
    expect(episode.supports_timeline).toBe(false);
  });

  it('populates source_action_context with classic alert metadata', () => {
    const episode = mapClassicAlertToEpisode(baseSource, TEST_INDEX);
    const ctx = episode.source_action_context as ClassicAlertActionContext;

    expect(ctx).toEqual({
      index: TEST_INDEX,
      alertUuid: 'alert-uuid-1',
      instanceId: 'instance-1',
      ruleId: 'rule-uuid-1',
      ruleTypeId: 'apm.error_rate',
      workflowStatus: 'open',
      workflowTags: ['tag-a', 'tag-b'],
      caseIds: ['case-1', 'case-2'],
    });
  });

  it('defaults caseIds to an empty array when the alert is not attached to a case', () => {
    const { 'kibana.alert.case_ids': _caseIds, ...withoutCaseIds } = baseSource;
    const episode = mapClassicAlertToEpisode(withoutCaseIds, TEST_INDEX);
    const ctx = episode.source_action_context as ClassicAlertActionContext;

    expect(ctx.caseIds).toEqual([]);
  });

  it('handles missing optional fields gracefully', () => {
    const minimalSource = {
      '@timestamp': '2024-01-01T00:00:00.000Z',
      'kibana.alert.uuid': 'uuid-minimal',
      'kibana.alert.status': 'recovered',
      'kibana.alert.rule.uuid': 'rule-1',
    };

    const episode = mapClassicAlertToEpisode(minimalSource, TEST_INDEX);

    expect(episode['episode.id']).toBe('uuid-minimal');
    expect(episode['episode.status']).toBe(ALERT_EPISODE_STATUS.INACTIVE);
    expect(episode['rule.name']).toBeUndefined();
    expect(episode.reason).toBeUndefined();
    expect(episode.severity).toBeNull();
    expect(episode.last_tags).toEqual([]);
    expect(episode.last_assignee_uid).toBeNull();
    expect(episode.episode_data).toBeNull();
    expect(episode.source_grouping).toBeUndefined();
  });

  it('computes duration from start/end when kibana.alert.duration.us is absent', () => {
    const source = {
      'kibana.alert.uuid': 'uuid-1',
      'kibana.alert.start': '2024-01-01T00:00:00.000Z',
      'kibana.alert.end': '2024-01-01T00:05:00.000Z',
      '@timestamp': '2024-01-01T00:05:00.000Z',
      'kibana.alert.status': 'recovered',
      'kibana.alert.rule.uuid': 'rule-1',
    };

    const episode = mapClassicAlertToEpisode(source, TEST_INDEX);
    expect(episode.duration).toBe(300_000);
  });

  it('handles all typed optional fields', () => {
    const source = {
      'kibana.alert.uuid': 'uuid-1',
      'kibana.alert.start': '2024-01-01T00:00:00.000Z',
      '@timestamp': '2024-01-01T00:00:00.000Z',
      'kibana.alert.status': 'active',
      'kibana.alert.rule.uuid': 'rule-uuid',
      'kibana.alert.duration.us': 5_000_000,
    };

    const episode = mapClassicAlertToEpisode(source, TEST_INDEX);
    expect(episode['episode.id']).toBe('uuid-1');
    expect(episode.duration).toBe(5_000);
  });

  it('does not include v2-only snooze fields and sets last_ack_action from workflow status', () => {
    const episode = mapClassicAlertToEpisode(baseSource, TEST_INDEX);
    expect(episode.last_ack_action).toBeNull();
    expect(episode).not.toHaveProperty('last_snooze_action');
    expect(episode).not.toHaveProperty('snoozed_until');
  });

  it('preserves classic warning severity without mapping it to medium', () => {
    const episode = mapClassicAlertToEpisode(
      { ...baseSource, 'kibana.alert.severity': 'Warning' },
      TEST_INDEX
    );

    expect(episode.severity).toBe('warning');
  });

  it('maps the stored kibana.alert.rule.tags onto source_rule_tags', () => {
    const withTags = mapClassicAlertToEpisode(
      { ...baseSource, 'kibana.alert.rule.tags': ['prod', 'payments'] },
      TEST_INDEX
    );
    const withoutTags = mapClassicAlertToEpisode(baseSource, TEST_INDEX);

    expect(withTags.source_rule_tags).toEqual(['prod', 'payments']);
    expect(withoutTags.source_rule_tags).toEqual([]);
  });

  it('maps kibana.alert.grouping onto source_grouping', () => {
    const episode = mapClassicAlertToEpisode(
      {
        ...baseSource,
        'kibana.alert.grouping': { host: { name: 'web-01' }, 'service.name': 'api' },
      },
      TEST_INDEX
    );

    expect(episode.source_grouping).toEqual({
      'host.name': 'web-01',
      'service.name': 'api',
    });
  });

  it('omits empty nested grouping objects from source_grouping', () => {
    const episode = mapClassicAlertToEpisode(
      {
        ...baseSource,
        'kibana.alert.grouping': { host: {}, 'service.name': 'api' },
      },
      TEST_INDEX
    );

    expect(episode.source_grouping).toEqual({
      'service.name': 'api',
    });
  });

  it('maps kibana.alert.flapping true to is_flapping true', () => {
    const episode = mapClassicAlertToEpisode({ ...baseSource, [ALERT_FLAPPING]: true }, TEST_INDEX);
    expect(episode.is_flapping).toBe(true);
  });

  it('defaults is_flapping to false when kibana.alert.flapping is absent', () => {
    const episode = mapClassicAlertToEpisode(baseSource, TEST_INDEX);
    expect(episode.is_flapping).toBe(false);
  });

  it.each([
    [
      ['mw-1', 'mw-2'],
      ['mw-1', 'mw-2'],
    ],
    ['mw-1', ['mw-1']],
    [undefined, []],
  ])('maps the maintenance window ids %p onto %p', (source, expected) => {
    const episode = mapClassicAlertToEpisode(
      { ...baseSource, [ALERT_MAINTENANCE_WINDOW_IDS]: source },
      TEST_INDEX
    );
    expect(episode.maintenance_window_ids).toEqual(expected);
  });

  it('populates custom_fields for requested extraSourceFields across flat, nested, array-of-objects, and .keyword keys', () => {
    const episode = mapClassicAlertToEpisode(
      {
        ...baseSource,
        host: { name: 'web-01', ip: ['10.0.0.1'] },
        'service.name': 'checkout',
        'custom.entries': [{ host: 'web-01' }, { host: 'web-02' }],
        cluster: {
          nodes: [{ name: 'node-1', tags: ['primary', 'east'] }, { tags: ['west'] }],
        },
      },
      TEST_INDEX,
      [
        'host.name',
        'host.ip.keyword',
        'service.name',
        'custom.entries.host',
        'cluster.nodes.name',
        'cluster.nodes.tags',
        'cluster.nodes.missing',
        'missing.field',
      ]
    );

    expect(episode.custom_fields).toEqual({
      'host.name': 'web-01',
      'host.ip.keyword': ['10.0.0.1'],
      'service.name': 'checkout',
      'custom.entries.host': ['web-01', 'web-02'],
      'cluster.nodes.name': ['node-1'],
      'cluster.nodes.tags': ['primary', 'east', 'west'],
    });
  });

  it('uses deterministic longest-prefix precedence regardless of _source key order', () => {
    const dottedFirst = mapClassicAlertToEpisode(
      {
        ...baseSource,
        'kibana.alert': { grouping: { env: 'dotted-prefix' } },
        kibana: { alert: { grouping: { env: 'nested' } } },
      },
      TEST_INDEX,
      ['kibana.alert.grouping.env']
    );
    const nestedFirst = mapClassicAlertToEpisode(
      {
        ...baseSource,
        kibana: { alert: { grouping: { env: 'nested' } } },
        'kibana.alert': { grouping: { env: 'dotted-prefix' } },
      },
      TEST_INDEX,
      ['kibana.alert.grouping.env']
    );

    expect(dottedFirst.custom_fields).toEqual({ 'kibana.alert.grouping.env': 'dotted-prefix' });
    expect(nestedFirst.custom_fields).toEqual({ 'kibana.alert.grouping.env': 'dotted-prefix' });
  });

  it('omits custom_fields when none of the requested extraSourceFields are present', () => {
    const episode = mapClassicAlertToEpisode(baseSource, TEST_INDEX, ['host.name']);
    expect(episode.custom_fields).toBeUndefined();
  });
});
