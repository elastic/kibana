/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataView } from '@kbn/data-views-plugin/common';
import { ALERT_EPISODE_STATUS, type FindRulesResponse } from '@kbn/alerting-v2-schemas';
import { CLASSIC_EPISODE_SOURCE_ID } from '../classic_alerts/constants';
import type { ClassicAlertActionContext } from '../classic_alerts/utils/map_alert';
import type { AlertEpisode } from '../queries/episodes_query';
import {
  ALERT_GROUP_BY_PRESET,
  buildAlertGroupTree,
  collectGroupAlerts,
  extractGroupValue,
  getExtraClassicSourceFields,
  getGroupByFieldLabel,
  isAlertGroupByPreset,
  normalizeGroupByFields,
  NULL_GROUP_KEY,
  NULL_GROUP_LABEL,
  UNGROUPED_GROUP_KEY,
  type AlertGroupingContext,
} from './alert_grouping';

type CachedRule = FindRulesResponse['items'][number];

const makeAlert = (overrides: Partial<AlertEpisode> = {}): AlertEpisode => ({
  '@timestamp': '2026-01-01T00:00:00.000Z',
  'episode.id': 'alert-1',
  'episode.status': ALERT_EPISODE_STATUS.ACTIVE,
  'rule.id': 'rule-1',
  group_hash: 'gh-1',
  first_timestamp: '2026-01-01T00:00:00.000Z',
  last_timestamp: '2026-01-01T00:00:00.000Z',
  duration: 0,
  ...overrides,
});

const makeClassicAlert = (
  overrides: Partial<AlertEpisode> = {},
  actionContextOverrides: Partial<ClassicAlertActionContext> = {}
): AlertEpisode =>
  makeAlert({
    source_id: CLASSIC_EPISODE_SOURCE_ID,
    supports_actions: false,
    supports_timeline: false,
    source_action_context: {
      index: '.alerts-test',
      alertUuid: 'classic-uuid',
      instanceId: 'instance-1',
      ruleId: 'classic-rule-1',
      ruleTypeId: '.es-query',
      workflowStatus: 'open',
      workflowTags: [],
      caseIds: [],
      ...actionContextOverrides,
    },
    ...overrides,
  });

const makeRule = (id: string, name: string, groupingFields: string[] = []): CachedRule =>
  ({
    id,
    metadata: { name },
    grouping: { fields: groupingFields },
  }) as unknown as CachedRule;

const makeDataView = (field: string, convertToText: (value: unknown) => string): DataView => {
  const fieldStub = { name: field };
  return {
    getFieldByName: jest.fn((name: string) => (name === field ? fieldStub : undefined)),
    getFormatterForField: jest.fn(() => ({ convertToText })),
  } as unknown as DataView;
};

describe('alert_grouping', () => {
  describe('isAlertGroupByPreset & getGroupByFieldLabel', () => {
    it('identifies built-in presets and rejects custom fields', () => {
      expect(isAlertGroupByPreset(ALERT_GROUP_BY_PRESET.RULE)).toBe(true);
      expect(isAlertGroupByPreset(ALERT_GROUP_BY_PRESET.GROUP)).toBe(true);
      expect(isAlertGroupByPreset(ALERT_GROUP_BY_PRESET.SOURCE)).toBe(true);
      expect(isAlertGroupByPreset('data.host.name')).toBe(false);
    });

    it('returns display labels for presets and raw field names for custom fields', () => {
      expect(getGroupByFieldLabel('rule')).toBe('Rule');
      expect(getGroupByFieldLabel('group')).toBe('Group');
      expect(getGroupByFieldLabel('source')).toBe('Source');
      expect(getGroupByFieldLabel('data.host.name')).toBe('data.host.name');
    });
  });

  describe('normalizeGroupByFields', () => {
    it('trims, deduplicates, strips empty strings, and caps at 3 levels', () => {
      expect(normalizeGroupByFields(undefined)).toEqual([]);
      expect(normalizeGroupByFields([])).toEqual([]);
      expect(
        normalizeGroupByFields([
          ' rule ',
          '',
          'rule',
          'group',
          'source',
          'data.host.name',
          'data.service.name',
        ])
      ).toEqual(['rule', 'group', 'source']);
    });
  });

  describe('getExtraClassicSourceFields', () => {
    it('returns empty array for built-in presets and already-mapped classic fields', () => {
      expect(getExtraClassicSourceFields([])).toEqual([]);
      expect(getExtraClassicSourceFields(['rule', 'group', 'source'])).toEqual([]);
      expect(
        getExtraClassicSourceFields([
          'kibana.alert.severity',
          'kibana.alert.rule.category',
          'kibana.alert.grouping.host.name',
        ])
      ).toEqual([]);
    });

    it('returns deduplicated sorted sub-paths for data.* and unmapped classic fields', () => {
      expect(
        getExtraClassicSourceFields(['data.service.name', 'host.ip', 'data.host.name'])
      ).toEqual(['host.ip', 'host.name', 'service.name']);
    });

    it('skips mapped classic fields and grouping paths even when prefixed with data. or suffixed with .keyword', () => {
      expect(
        getExtraClassicSourceFields([
          'data.kibana.alert.severity',
          'kibana.alert.reason.keyword',
          'kibana.alert.grouping',
        ])
      ).toEqual([]);
      expect(
        getExtraClassicSourceFields([
          'data.kibana.alert.grouping',
          'data.kibana.alert.grouping.host.name',
        ])
      ).toEqual([]);
    });

    it('includes kibana.alert.end and Object.prototype names in extra classic source fields', () => {
      expect(getExtraClassicSourceFields(['kibana.alert.end'])).toEqual(['kibana.alert.end']);
      expect(getExtraClassicSourceFields(['__proto__', 'constructor', 'toString'])).toEqual([
        '__proto__',
        'constructor',
        'toString',
      ]);
    });
  });

  describe('Rule preset', () => {
    it('groups by rule.id using cached rule name, event rule.name, data.rule_name, or short ID', () => {
      const rulesCache = {
        'rule-cached': makeRule('rule-cached', 'High CPU'),
      };
      const context: AlertGroupingContext = { rulesCache };

      const cachedAlert = makeAlert({ 'episode.id': '1', 'rule.id': 'rule-cached' });
      const classicNamedAlert = makeClassicAlert({
        'episode.id': '2',
        'rule.id': 'rule-classic',
        'rule.name': 'Classic Disk Alert',
      });
      const dataNamedAlert = makeAlert({
        'episode.id': '3',
        'rule.id': 'rule-data',
        episode_data: JSON.stringify({ rule_name: 'External Rule' }),
      });
      const shortIdAlert = makeAlert({
        'episode.id': '4',
        'rule.id': 'abcdef123456',
      });
      const rulelessNamedAlert = makeAlert({
        'episode.id': '5',
        'rule.id': '',
        episode_data: JSON.stringify({ rule_name: 'PagerDuty Trigger' }),
      });
      const rulelessUnnamedAlert = makeAlert({
        'episode.id': '6',
        'rule.id': '',
      });

      expect(extractGroupValue(cachedAlert, 'rule', context)).toMatchObject({
        key: 'rule:rule-cached',
        label: 'High CPU',
        ruleId: 'rule-cached',
      });
      expect(extractGroupValue(classicNamedAlert, 'rule', context)).toMatchObject({
        key: 'rule:rule-classic',
        label: 'Classic Disk Alert',
        ruleId: 'rule-classic',
      });
      expect(extractGroupValue(dataNamedAlert, 'rule', context)).toMatchObject({
        key: 'rule:rule-data',
        label: 'External Rule',
        ruleId: 'rule-data',
      });
      expect(extractGroupValue(shortIdAlert, 'rule', context)).toMatchObject({
        key: 'rule:abcdef123456',
        label: 'abcdef1',
        ruleId: 'abcdef123456',
      });
      expect(extractGroupValue(rulelessNamedAlert, 'rule', context)).toMatchObject({
        key: 'ruleName:PagerDuty Trigger',
        label: 'PagerDuty Trigger',
      });
      expect(extractGroupValue(rulelessUnnamedAlert, 'rule', context)).toMatchObject({
        key: NULL_GROUP_KEY,
        label: NULL_GROUP_LABEL,
        isNullGroup: true,
      });
    });
  });

  describe('Group preset', () => {
    it('merges universal and classic alerts with identical canonicalized grouping key-values regardless of field order', () => {
      const rulesCache = {
        'universal-rule': makeRule('universal-rule', 'Universal Rule', [
          'service.name',
          'host.name',
        ]),
      };
      const context: AlertGroupingContext = { rulesCache };

      const universalAlert = makeAlert({
        'episode.id': 'universal-1',
        'rule.id': 'universal-rule',
        episode_data: JSON.stringify({
          host: { name: 'web-01' },
          service: { name: 'checkout' },
        }),
      });

      const classicAlert = makeClassicAlert({
        'episode.id': 'classic-1',
        'rule.id': 'classic-rule',
        source_grouping: {
          'host.name': 'web-01',
          'service.name': 'checkout',
        },
      });

      const tree = buildAlertGroupTree([universalAlert, classicAlert], ['group'], context);

      expect(tree).toHaveLength(1);
      expect(tree[0].count).toBe(2);
      expect(tree[0].groupingFields).toEqual(['host.name', 'service.name']);
      expect(tree[0].label).toBe('host.name: web-01, service.name: checkout');
      expect(tree[0].alerts.map((alert) => alert['episode.id'])).toEqual([
        'universal-1',
        'classic-1',
      ]);
    });

    it('buckets ungrouped universal alerts and classic wildcard (*) instances under Ungrouped', () => {
      const rulesCache = {
        'ungrouped-rule': makeRule('ungrouped-rule', 'Flat Rule', []),
      };
      const context: AlertGroupingContext = { rulesCache };

      const universalUngrouped = makeAlert({
        'episode.id': 'universal-flat',
        'rule.id': 'ungrouped-rule',
      });
      const classicWildcard = makeClassicAlert(
        {
          'episode.id': 'classic-star',
          source_grouping: { 'host.name': 'ignored-when-wildcard' },
        },
        { instanceId: '*' }
      );
      const classicEmptyGrouping = makeClassicAlert({
        'episode.id': 'classic-empty',
        source_grouping: undefined,
      });

      const tree = buildAlertGroupTree(
        [universalUngrouped, classicWildcard, classicEmptyGrouping],
        ['group'],
        context
      );

      expect(tree).toHaveLength(1);
      expect(tree[0]).toMatchObject({
        key: UNGROUPED_GROUP_KEY,
        label: 'Ungrouped',
        isUngrouped: true,
        count: 3,
      });
    });

    it('buckets alerts whose rule configures grouping fields but lacks values into the null group instead of Ungrouped', () => {
      const rulesCache = {
        'grouped-rule': makeRule('grouped-rule', 'Grouped Rule', ['host.name']),
        'ungrouped-rule': makeRule('ungrouped-rule', 'Ungrouped Rule', []),
      };
      const context: AlertGroupingContext = { rulesCache };

      const missingGroupingValue = makeAlert({
        'episode.id': 'missing-val',
        'rule.id': 'grouped-rule',
        episode_data: JSON.stringify({ other: 'value' }),
      });
      const ungroupedAlert = makeAlert({
        'episode.id': 'flat',
        'rule.id': 'ungrouped-rule',
      });

      const tree = buildAlertGroupTree([missingGroupingValue, ungroupedAlert], ['group'], context);

      expect(
        tree.map((node) => ({
          key: node.key,
          label: node.label,
          isNullGroup: node.isNullGroup,
          isUngrouped: node.isUngrouped,
          count: node.count,
        }))
      ).toEqual([
        {
          key: NULL_GROUP_KEY,
          label: NULL_GROUP_LABEL,
          isNullGroup: true,
          isUngrouped: undefined,
          count: 1,
        },
        {
          key: UNGROUPED_GROUP_KEY,
          label: 'Ungrouped',
          isNullGroup: undefined,
          isUngrouped: true,
          count: 1,
        },
      ]);
    });

    it('keys Group buckets by canonical raw values rather than DataView-formatted labels', () => {
      const rulesCache = {
        'bytes-rule': makeRule('bytes-rule', 'Bytes Rule', ['response.bytes']),
      };
      const dataView = makeDataView('response.bytes', (value) =>
        Math.round(Number(value)).toLocaleString('en-US')
      );
      const context: AlertGroupingContext = {
        rulesCache,
        sourceDataViewsByRule: new Map([['bytes-rule', dataView]]),
      };

      const universalExact = makeAlert({
        'episode.id': 'u-1000',
        'rule.id': 'bytes-rule',
        episode_data: JSON.stringify({ response: { bytes: 1000 } }),
      });
      const classicExact = makeClassicAlert({
        'episode.id': 'c-1000',
        source_grouping: { 'response.bytes': 1000 },
      });
      const universalRounded = makeAlert({
        'episode.id': 'u-1000-4',
        'rule.id': 'bytes-rule',
        episode_data: JSON.stringify({ response: { bytes: 1000.4 } }),
      });

      const tree = buildAlertGroupTree(
        [universalExact, classicExact, universalRounded],
        ['group'],
        context
      );

      expect(tree).toHaveLength(2);
      expect(tree[0].count).toBe(2);
      expect(tree[0].label).toBe('response.bytes: 1,000');
      expect(tree[0].alerts.map((alert) => alert['episode.id'])).toEqual(['u-1000', 'c-1000']);
      expect(tree[1].count).toBe(1);
      expect(tree[1].label).toBe('response.bytes: 1,000');
      expect(tree[1].alerts.map((alert) => alert['episode.id'])).toEqual(['u-1000-4']);
    });
  });

  describe('Source preset', () => {
    it('groups Universal (including internal), Classic, and connector-sourced alerts separately', () => {
      const context: AlertGroupingContext = {
        rulesCache: {},
        additionalSource: { id: CLASSIC_EPISODE_SOURCE_ID, label: 'Classic' },
      };

      const universalAlert = makeAlert({ 'episode.id': 'u1' });
      const internalAlert = makeAlert({ 'episode.id': 'u2', source: 'internal' });
      const classicAlert = makeClassicAlert({ 'episode.id': 'c1' });
      const connectorAlert = makeAlert({ 'episode.id': 'p1', source: 'pagerduty' });

      const tree = buildAlertGroupTree(
        [universalAlert, internalAlert, classicAlert, connectorAlert],
        ['source'],
        context
      );

      expect(tree.map((node) => ({ key: node.key, label: node.label, count: node.count }))).toEqual(
        [
          { key: 'source:universal', label: 'Universal', count: 2 },
          { key: `source:${CLASSIC_EPISODE_SOURCE_ID}`, label: 'Classic', count: 1 },
          { key: 'connector:pagerduty', label: 'pagerduty', count: 1 },
        ]
      );
    });
  });

  describe('Custom fields', () => {
    it('matches data.<field> across universal episode_data, classic source_grouping, and classic custom_fields fallback', () => {
      const context: AlertGroupingContext = { rulesCache: {} };

      const universalAlert = makeAlert({
        'episode.id': 'universal-1',
        episode_data: JSON.stringify({ host: { name: 'web-01' } }),
      });
      const classicGroupedAlert = makeClassicAlert({
        'episode.id': 'classic-grouped',
        source_grouping: { 'host.name': 'web-01' },
      });
      const classicEcsFallbackAlert = makeClassicAlert({
        'episode.id': 'classic-ecs',
        custom_fields: { 'host.name': 'web-01' },
      });
      const missingAlert = makeAlert({
        'episode.id': 'missing-1',
        episode_data: JSON.stringify({ other: 'value' }),
      });

      const tree = buildAlertGroupTree(
        [universalAlert, classicGroupedAlert, classicEcsFallbackAlert, missingAlert],
        ['data.host.name'],
        context
      );

      expect(tree).toHaveLength(2);
      expect(tree[0]).toMatchObject({
        label: 'web-01',
        count: 3,
        isNullGroup: undefined,
      });
      expect(tree[1]).toMatchObject({
        key: NULL_GROUP_KEY,
        label: NULL_GROUP_LABEL,
        isNullGroup: true,
        count: 1,
      });
    });

    it('reads classic mapped fields without custom_fields and buckets universal rows in the null group', () => {
      const context: AlertGroupingContext = { rulesCache: {} };

      const classicAlert = makeClassicAlert({
        'episode.id': 'c-1',
        rule_category: 'Infrastructure',
      });
      const classicCustomAlert = makeClassicAlert({
        'episode.id': 'c-2',
        custom_fields: { 'host.ip': '10.0.0.1' },
      });
      const universalAlert = makeAlert({ 'episode.id': 'universal-1' });

      const categoryTree = buildAlertGroupTree(
        [classicAlert, universalAlert],
        ['kibana.alert.rule.category'],
        context
      );
      expect(categoryTree.map((n) => ({ label: n.label, isNull: Boolean(n.isNullGroup) }))).toEqual(
        [
          { label: NULL_GROUP_LABEL, isNull: true },
          { label: 'Infrastructure', isNull: false },
        ]
      );

      const ipTree = buildAlertGroupTree(
        [classicCustomAlert, universalAlert],
        ['host.ip'],
        context
      );
      expect(ipTree.map((n) => ({ label: n.label, count: n.count }))).toEqual([
        { label: NULL_GROUP_LABEL, count: 1 },
        { label: '10.0.0.1', count: 1 },
      ]);
    });

    it('joins multi-value arrays into a single label and treats empty arrays/strings as null group', () => {
      const context: AlertGroupingContext = { rulesCache: {} };

      const multiAlert = makeAlert({
        'episode.id': 'multi',
        episode_data: JSON.stringify({ tags: ['prod', 'us-east'] }),
      });
      const emptyArrayAlert = makeAlert({
        'episode.id': 'empty-arr',
        episode_data: JSON.stringify({ tags: [] }),
      });
      const blankStringAlert = makeAlert({
        'episode.id': 'blank-str',
        episode_data: JSON.stringify({ tags: '   ' }),
      });

      const tree = buildAlertGroupTree(
        [multiAlert, emptyArrayAlert, blankStringAlert],
        ['data.tags'],
        context
      );

      expect(tree).toHaveLength(2);
      expect(tree[0]).toMatchObject({
        key: NULL_GROUP_KEY,
        label: NULL_GROUP_LABEL,
        isNullGroup: true,
        count: 2,
      });
      expect(tree[1]).toMatchObject({
        label: 'prod, us-east',
        count: 1,
      });
    });

    it('resolves data.<mappedClassicField> and .keyword suffixes across universal and classic alerts', () => {
      const context: AlertGroupingContext = { rulesCache: {} };

      const classicSeverityAlert = makeClassicAlert({
        'episode.id': 'c-sev',
        severity: 'high',
      });
      expect(
        extractGroupValue(classicSeverityAlert, 'data.kibana.alert.severity', context)
      ).toMatchObject({
        key: 'value:high',
        label: 'high',
      });
      expect(
        extractGroupValue(classicSeverityAlert, 'kibana.alert.severity.keyword', context)
      ).toMatchObject({
        key: 'value:high',
        label: 'high',
      });

      const universalAlert = makeAlert({
        'episode.id': 'universal-kw',
        episode_data: JSON.stringify({ host: { name: 'web-01' } }),
      });
      const classicGroupedAlert = makeClassicAlert({
        'episode.id': 'c-kw',
        source_grouping: { 'host.name': 'web-01' },
      });
      const tree = buildAlertGroupTree(
        [universalAlert, classicGroupedAlert],
        ['data.host.name.keyword'],
        context
      );
      expect(tree).toHaveLength(1);
      expect(tree[0]).toMatchObject({ label: 'web-01', count: 2 });

      const classicKeywordGroupingAlert = makeClassicAlert({
        'episode.id': 'c-kw-stored',
        source_grouping: { 'host.name.keyword': 'web-01' },
      });
      const baseTree = buildAlertGroupTree(
        [universalAlert, classicKeywordGroupingAlert],
        ['data.host.name'],
        context
      );
      expect(baseTree).toHaveLength(1);
      expect(baseTree[0]).toMatchObject({ label: 'web-01', count: 2 });

      expect(
        extractGroupValue(classicKeywordGroupingAlert, 'kibana.alert.grouping.host.name', context)
      ).toMatchObject({
        key: 'value:web-01',
        label: 'web-01',
      });
      expect(
        extractGroupValue(
          classicKeywordGroupingAlert,
          'kibana.alert.grouping.host.name.keyword',
          context
        )
      ).toMatchObject({
        key: 'value:web-01',
        label: 'web-01',
      });

      const bothKeysAlert = makeClassicAlert({
        'episode.id': 'c-both',
        source_grouping: { 'host.name': 'base-val', 'host.name.keyword': 'kw-val' },
      });
      expect(extractGroupValue(bothKeysAlert, 'data.host.name', context)).toMatchObject({
        label: 'base-val',
      });
      expect(extractGroupValue(bothKeysAlert, 'data.host.name.keyword', context)).toMatchObject({
        label: 'kw-val',
      });
    });

    it('extracts kibana.alert.grouping sub-fields and bare kibana.alert.grouping on classic alerts', () => {
      const context: AlertGroupingContext = { rulesCache: {} };
      const classicAlert = makeClassicAlert({
        'episode.id': 'c-grp',
        source_grouping: { 'host.name': 'web-02' },
      });

      expect(
        extractGroupValue(classicAlert, 'kibana.alert.grouping.host.name', context)
      ).toMatchObject({
        key: 'value:web-02',
        label: 'web-02',
      });
      expect(extractGroupValue(classicAlert, 'kibana.alert.grouping', context)).toMatchObject({
        key: 'value:web-02',
        label: 'web-02',
      });
      expect(
        extractGroupValue(classicAlert, 'data.kibana.alert.grouping.host.name', context)
      ).toMatchObject({
        key: 'value:web-02',
        label: 'web-02',
      });
    });

    it('handles malformed episode_data JSON without throwing', () => {
      const context: AlertGroupingContext = { rulesCache: {} };
      const badJsonAlert = makeAlert({
        'episode.id': 'bad-json',
        'rule.id': 'abcdef123456',
        episode_data: '{not-valid-json',
      });

      expect(extractGroupValue(badJsonAlert, 'data.host.name', context)).toMatchObject({
        key: NULL_GROUP_KEY,
        label: NULL_GROUP_LABEL,
        isNullGroup: true,
      });
      expect(extractGroupValue(badJsonAlert, 'rule', context)).toMatchObject({
        key: 'rule:abcdef123456',
        label: 'abcdef1',
      });
    });

    it('reads kibana.alert.end from custom_fields and kibana.alert.start from triggered_at without falling back to normalized timestamps', () => {
      const context: AlertGroupingContext = { rulesCache: {} };
      const activeClassicAlert = makeClassicAlert({
        'episode.id': 'c-active',
        first_timestamp: '2026-01-01T00:00:00.000Z',
        last_timestamp: '2026-01-01T00:05:00.000Z',
        triggered_at: undefined,
      });
      const recoveredClassicAlert = makeClassicAlert({
        'episode.id': 'c-recovered',
        triggered_at: '2026-01-01T00:01:00.000Z',
        custom_fields: { 'kibana.alert.end': '2026-01-01T00:10:00.000Z' },
      });

      expect(extractGroupValue(activeClassicAlert, 'kibana.alert.end', context)).toMatchObject({
        key: NULL_GROUP_KEY,
        label: NULL_GROUP_LABEL,
        isNullGroup: true,
      });
      expect(extractGroupValue(activeClassicAlert, 'kibana.alert.start', context)).toMatchObject({
        key: NULL_GROUP_KEY,
        label: NULL_GROUP_LABEL,
        isNullGroup: true,
      });
      expect(extractGroupValue(recoveredClassicAlert, 'kibana.alert.end', context)).toMatchObject({
        key: 'value:2026-01-01T00:10:00.000Z',
        label: '2026-01-01T00:10:00.000Z',
      });
      expect(extractGroupValue(recoveredClassicAlert, 'kibana.alert.start', context)).toMatchObject(
        {
          key: 'value:2026-01-01T00:01:00.000Z',
          label: '2026-01-01T00:01:00.000Z',
        }
      );
    });

    it('ignores Object.prototype property names on classic alerts without throwing', () => {
      const context: AlertGroupingContext = { rulesCache: {} };
      const classicAlert = makeClassicAlert({ 'episode.id': 'c-proto' });

      for (const field of ['__proto__', 'constructor', 'toString', 'data.__proto__']) {
        expect(extractGroupValue(classicAlert, field, context)).toMatchObject({
          key: NULL_GROUP_KEY,
          label: NULL_GROUP_LABEL,
          isNullGroup: true,
        });
      }
    });
  });

  describe('Multi-level nesting & sorting', () => {
    it('returns an empty array when alerts or groupByFields are empty', () => {
      const context: AlertGroupingContext = { rulesCache: {} };
      expect(buildAlertGroupTree([], ['rule'], context)).toEqual([]);
      expect(buildAlertGroupTree([makeAlert()], [], context)).toEqual([]);
      expect(buildAlertGroupTree([makeAlert()], ['   '], context)).toEqual([]);
    });

    it('breaks count ties alphabetically by label', () => {
      const context: AlertGroupingContext = { rulesCache: {} };
      const alerts = [
        makeAlert({ 'episode.id': '1', episode_data: JSON.stringify({ region: 'us-west' }) }),
        makeAlert({ 'episode.id': '2', episode_data: JSON.stringify({ region: 'ap-south' }) }),
        makeAlert({ 'episode.id': '3', episode_data: JSON.stringify({ region: 'eu-west' }) }),
      ];

      const tree = buildAlertGroupTree(alerts, ['data.region'], context);
      expect(tree.map((node) => node.label)).toEqual(['ap-south', 'eu-west', 'us-west']);
    });

    it('supports up to 3 nested levels, sorts buckets by count descending with label tie-breaking, and stores alerts only on leaves', () => {
      const rulesCache = {
        'rule-a': makeRule('rule-a', 'Alpha Rule'),
        'rule-b': makeRule('rule-b', 'Beta Rule'),
      };
      const context: AlertGroupingContext = {
        rulesCache,
        additionalSource: { id: CLASSIC_EPISODE_SOURCE_ID, label: 'Classic' },
      };

      const alerts = [
        makeAlert({
          'episode.id': 'alert-1',
          'rule.id': 'rule-a',
          episode_data: JSON.stringify({ env: 'prod' }),
        }),
        makeAlert({
          'episode.id': 'alert-2',
          'rule.id': 'rule-b',
          episode_data: JSON.stringify({ env: 'prod' }),
        }),
        makeAlert({
          'episode.id': 'alert-3',
          'rule.id': 'rule-b',
          episode_data: JSON.stringify({ env: 'prod' }),
        }),
        makeClassicAlert({
          'episode.id': 'alert-4',
          'rule.id': 'rule-b',
          'rule.name': 'Beta Rule',
          source_grouping: { env: 'staging' },
        }),
      ];

      const tree = buildAlertGroupTree(
        alerts,
        ['rule', 'source', 'data.env', 'data.ignored'],
        context
      );

      expect(tree.map((n) => ({ label: n.label, count: n.count }))).toEqual([
        { label: 'Beta Rule', count: 3 },
        { label: 'Alpha Rule', count: 1 },
      ]);

      const betaNode = tree[0];
      expect(betaNode.level).toBe(0);
      expect(betaNode.alerts).toEqual([]);
      expect(betaNode.children.map((c) => ({ label: c.label, count: c.count }))).toEqual([
        { label: 'Universal', count: 2 },
        { label: 'Classic', count: 1 },
      ]);

      const universalEnvLeaf = betaNode.children[0].children[0];
      expect(universalEnvLeaf.level).toBe(2);
      expect(universalEnvLeaf.label).toBe('prod');
      expect(universalEnvLeaf.children).toEqual([]);
      expect(universalEnvLeaf.alerts.map((alert) => alert['episode.id'])).toEqual([
        'alert-2',
        'alert-3',
      ]);
    });

    it('sorts null group normally by alert count descending alongside non-null groups', () => {
      const context: AlertGroupingContext = { rulesCache: {} };
      const alerts = [
        makeAlert({ 'episode.id': '1', episode_data: JSON.stringify({ region: 'eu' }) }),
        makeAlert({ 'episode.id': '2' }),
        makeAlert({ 'episode.id': '3' }),
        makeAlert({ 'episode.id': '4' }),
      ];

      const tree = buildAlertGroupTree(alerts, ['data.region'], context);

      expect(tree.map((n) => ({ label: n.label, count: n.count, isNull: n.isNullGroup }))).toEqual([
        { label: NULL_GROUP_LABEL, count: 3, isNull: true },
        { label: 'eu', count: 1, isNull: undefined },
      ]);
    });
  });

  describe('collectGroupAlerts', () => {
    it('returns leaf alerts directly and flattens alerts across nested parent groups', () => {
      const rulesCache = {
        'rule-1': makeRule('rule-1', 'High CPU'),
      };
      const context: AlertGroupingContext = { rulesCache };
      const alerts = [
        makeAlert({
          'episode.id': 'alert-1',
          'rule.id': 'rule-1',
          episode_data: JSON.stringify({ env: 'prod' }),
        }),
        makeAlert({
          'episode.id': 'alert-2',
          'rule.id': 'rule-1',
          episode_data: JSON.stringify({ env: 'staging' }),
        }),
      ];

      const tree = buildAlertGroupTree(alerts, ['rule', 'data.env'], context);
      expect(tree).toHaveLength(1);
      expect(tree[0].alerts).toEqual([]);
      expect(collectGroupAlerts(tree[0]).map((alert) => alert['episode.id'])).toEqual([
        'alert-1',
        'alert-2',
      ]);
      expect(collectGroupAlerts(tree[0].children[0]).map((alert) => alert['episode.id'])).toEqual([
        'alert-1',
      ]);
    });
  });
});
