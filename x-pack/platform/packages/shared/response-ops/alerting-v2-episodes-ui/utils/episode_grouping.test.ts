/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALERT_EPISODE_STATUS, type FindRulesResponse } from '@kbn/alerting-v2-schemas';
import { CLASSIC_EPISODE_SOURCE_ID } from '../classic_alerts/constants';
import type { ClassicAlertActionContext } from '../classic_alerts/utils/map_alert';
import type { AlertEpisode } from '../queries/episodes_query';
import {
  buildEpisodeGroupTree,
  EPISODE_GROUP_BY_PRESET,
  extractGroupValue,
  getExtraClassicSourceFields,
  getGroupByFieldLabel,
  isEpisodeGroupByPreset,
  normalizeGroupByFields,
  NULL_GROUP_KEY,
  NULL_GROUP_LABEL,
  UNGROUPED_GROUP_KEY,
  type EpisodeGroupingContext,
} from './episode_grouping';

type CachedRule = FindRulesResponse['items'][number];

const makeEpisode = (overrides: Partial<AlertEpisode> = {}): AlertEpisode => ({
  '@timestamp': '2026-01-01T00:00:00.000Z',
  'episode.id': 'ep-1',
  'episode.status': ALERT_EPISODE_STATUS.ACTIVE,
  'rule.id': 'rule-1',
  group_hash: 'gh-1',
  first_timestamp: '2026-01-01T00:00:00.000Z',
  last_timestamp: '2026-01-01T00:00:00.000Z',
  duration: 0,
  ...overrides,
});

const makeClassicEpisode = (
  overrides: Partial<AlertEpisode> = {},
  actionContextOverrides: Partial<ClassicAlertActionContext> = {}
): AlertEpisode =>
  makeEpisode({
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

describe('episode_grouping', () => {
  describe('isEpisodeGroupByPreset & getGroupByFieldLabel', () => {
    it('identifies built-in presets and rejects custom fields', () => {
      expect(isEpisodeGroupByPreset(EPISODE_GROUP_BY_PRESET.RULE)).toBe(true);
      expect(isEpisodeGroupByPreset(EPISODE_GROUP_BY_PRESET.GROUP)).toBe(true);
      expect(isEpisodeGroupByPreset(EPISODE_GROUP_BY_PRESET.SOURCE)).toBe(true);
      expect(isEpisodeGroupByPreset('data.host.name')).toBe(false);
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

    it('skips mapped classic fields even when prefixed with data. or suffixed with .keyword', () => {
      expect(
        getExtraClassicSourceFields(['data.kibana.alert.severity', 'kibana.alert.reason.keyword'])
      ).toEqual([]);
    });
  });

  describe('Rule preset', () => {
    it('groups by rule.id using cached rule name, event rule.name, data.rule_name, or short ID', () => {
      const rulesCache = {
        'rule-cached': makeRule('rule-cached', 'High CPU'),
      };
      const context: EpisodeGroupingContext = { rulesCache };

      const epCached = makeEpisode({ 'episode.id': '1', 'rule.id': 'rule-cached' });
      const epClassicName = makeClassicEpisode({
        'episode.id': '2',
        'rule.id': 'rule-classic',
        'rule.name': 'Classic Disk Alert',
      });
      const epDataName = makeEpisode({
        'episode.id': '3',
        'rule.id': 'rule-data',
        episode_data: JSON.stringify({ rule_name: 'External Rule' }),
      });
      const epShortId = makeEpisode({
        'episode.id': '4',
        'rule.id': 'abcdef123456',
      });
      const epRulelessNamed = makeEpisode({
        'episode.id': '5',
        'rule.id': '',
        episode_data: JSON.stringify({ rule_name: 'PagerDuty Trigger' }),
      });
      const epRulelessUnnamed = makeEpisode({
        'episode.id': '6',
        'rule.id': '',
      });

      expect(extractGroupValue(epCached, 'rule', context)).toMatchObject({
        key: 'rule:rule-cached',
        label: 'High CPU',
        ruleId: 'rule-cached',
      });
      expect(extractGroupValue(epClassicName, 'rule', context)).toMatchObject({
        key: 'rule:rule-classic',
        label: 'Classic Disk Alert',
        ruleId: 'rule-classic',
      });
      expect(extractGroupValue(epDataName, 'rule', context)).toMatchObject({
        key: 'rule:rule-data',
        label: 'External Rule',
        ruleId: 'rule-data',
      });
      expect(extractGroupValue(epShortId, 'rule', context)).toMatchObject({
        key: 'rule:abcdef123456',
        label: 'abcdef1',
        ruleId: 'abcdef123456',
      });
      expect(extractGroupValue(epRulelessNamed, 'rule', context)).toMatchObject({
        key: 'ruleName:PagerDuty Trigger',
        label: 'PagerDuty Trigger',
      });
      expect(extractGroupValue(epRulelessUnnamed, 'rule', context)).toMatchObject({
        key: NULL_GROUP_KEY,
        label: NULL_GROUP_LABEL,
        isNullGroup: true,
      });
    });
  });

  describe('Group preset', () => {
    it('merges v2 and classic alerts with identical canonicalized grouping key-values regardless of field order', () => {
      const rulesCache = {
        'v2-rule': makeRule('v2-rule', 'V2 Rule', ['service.name', 'host.name']),
      };
      const context: EpisodeGroupingContext = { rulesCache };

      const v2Episode = makeEpisode({
        'episode.id': 'v2-1',
        'rule.id': 'v2-rule',
        episode_data: JSON.stringify({
          host: { name: 'web-01' },
          service: { name: 'checkout' },
        }),
      });

      const classicEpisode = makeClassicEpisode({
        'episode.id': 'classic-1',
        'rule.id': 'classic-rule',
        source_grouping: {
          'host.name': 'web-01',
          'service.name': 'checkout',
        },
      });

      const tree = buildEpisodeGroupTree([v2Episode, classicEpisode], ['group'], context);

      expect(tree).toHaveLength(1);
      expect(tree[0].count).toBe(2);
      expect(tree[0].groupingFields).toEqual(['host.name', 'service.name']);
      expect(tree[0].label).toBe('host.name: web-01, service.name: checkout');
      expect(tree[0].episodes.map((ep) => ep['episode.id'])).toEqual(['v2-1', 'classic-1']);
    });

    it('buckets ungrouped v2 alerts and classic wildcard (*) instances under Ungrouped', () => {
      const rulesCache = {
        'ungrouped-rule': makeRule('ungrouped-rule', 'Flat Rule', []),
      };
      const context: EpisodeGroupingContext = { rulesCache };

      const v2Ungrouped = makeEpisode({ 'episode.id': 'v2-flat', 'rule.id': 'ungrouped-rule' });
      const classicWildcard = makeClassicEpisode(
        {
          'episode.id': 'classic-star',
          source_grouping: { 'host.name': 'ignored-when-wildcard' },
        },
        { instanceId: '*' }
      );
      const classicEmptyGrouping = makeClassicEpisode({
        'episode.id': 'classic-empty',
        source_grouping: undefined,
      });

      const tree = buildEpisodeGroupTree(
        [v2Ungrouped, classicWildcard, classicEmptyGrouping],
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
  });

  describe('Source preset', () => {
    it('groups Universal (including internal), Classic, and connector-sourced alerts separately', () => {
      const context: EpisodeGroupingContext = {
        rulesCache: {},
        additionalSource: { id: CLASSIC_EPISODE_SOURCE_ID, label: 'Classic' },
      };

      const universalEp = makeEpisode({ 'episode.id': 'u1' });
      const internalEp = makeEpisode({ 'episode.id': 'u2', source: 'internal' });
      const classicEp = makeClassicEpisode({ 'episode.id': 'c1' });
      const connectorEp = makeEpisode({ 'episode.id': 'p1', source: 'pagerduty' });

      const tree = buildEpisodeGroupTree(
        [universalEp, internalEp, classicEp, connectorEp],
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
    it('matches data.<field> across v2 episode_data, classic source_grouping, and classic custom_fields fallback', () => {
      const context: EpisodeGroupingContext = { rulesCache: {} };

      const v2Ep = makeEpisode({
        'episode.id': 'v2-1',
        episode_data: JSON.stringify({ host: { name: 'web-01' } }),
      });
      const classicGroupedEp = makeClassicEpisode({
        'episode.id': 'classic-grouped',
        source_grouping: { 'host.name': 'web-01' },
      });
      const classicEcsFallbackEp = makeClassicEpisode({
        'episode.id': 'classic-ecs',
        custom_fields: { 'host.name': 'web-01' },
      });
      const missingEp = makeEpisode({
        'episode.id': 'missing-1',
        episode_data: JSON.stringify({ other: 'value' }),
      });

      const tree = buildEpisodeGroupTree(
        [v2Ep, classicGroupedEp, classicEcsFallbackEp, missingEp],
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

    it('reads classic mapped fields without custom_fields and buckets v2 rows in the null group', () => {
      const context: EpisodeGroupingContext = { rulesCache: {} };

      const classicEp = makeClassicEpisode({
        'episode.id': 'c-1',
        rule_category: 'Infrastructure',
      });
      const classicCustomEp = makeClassicEpisode({
        'episode.id': 'c-2',
        custom_fields: { 'host.ip': '10.0.0.1' },
      });
      const v2Ep = makeEpisode({ 'episode.id': 'v2-1' });

      const categoryTree = buildEpisodeGroupTree(
        [classicEp, v2Ep],
        ['kibana.alert.rule.category'],
        context
      );
      expect(categoryTree.map((n) => ({ label: n.label, isNull: Boolean(n.isNullGroup) }))).toEqual(
        [
          { label: NULL_GROUP_LABEL, isNull: true },
          { label: 'Infrastructure', isNull: false },
        ]
      );

      const ipTree = buildEpisodeGroupTree([classicCustomEp, v2Ep], ['host.ip'], context);
      expect(ipTree.map((n) => ({ label: n.label, count: n.count }))).toEqual([
        { label: NULL_GROUP_LABEL, count: 1 },
        { label: '10.0.0.1', count: 1 },
      ]);
    });

    it('joins multi-value arrays into a single label and treats empty arrays/strings as null group', () => {
      const context: EpisodeGroupingContext = { rulesCache: {} };

      const multiEp = makeEpisode({
        'episode.id': 'multi',
        episode_data: JSON.stringify({ tags: ['prod', 'us-east'] }),
      });
      const emptyArrayEp = makeEpisode({
        'episode.id': 'empty-arr',
        episode_data: JSON.stringify({ tags: [] }),
      });
      const blankStringEp = makeEpisode({
        'episode.id': 'blank-str',
        episode_data: JSON.stringify({ tags: '   ' }),
      });

      const tree = buildEpisodeGroupTree(
        [multiEp, emptyArrayEp, blankStringEp],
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
  });

  describe('Multi-level nesting & sorting', () => {
    it('supports up to 3 nested levels, sorts buckets by count descending with label tie-breaking, and stores episodes only on leaves', () => {
      const rulesCache = {
        'rule-a': makeRule('rule-a', 'Alpha Rule'),
        'rule-b': makeRule('rule-b', 'Beta Rule'),
      };
      const context: EpisodeGroupingContext = {
        rulesCache,
        additionalSource: { id: CLASSIC_EPISODE_SOURCE_ID, label: 'Classic' },
      };

      const episodes = [
        makeEpisode({
          'episode.id': 'ep-1',
          'rule.id': 'rule-a',
          episode_data: JSON.stringify({ env: 'prod' }),
        }),
        makeEpisode({
          'episode.id': 'ep-2',
          'rule.id': 'rule-b',
          episode_data: JSON.stringify({ env: 'prod' }),
        }),
        makeEpisode({
          'episode.id': 'ep-3',
          'rule.id': 'rule-b',
          episode_data: JSON.stringify({ env: 'prod' }),
        }),
        makeClassicEpisode({
          'episode.id': 'ep-4',
          'rule.id': 'rule-b',
          'rule.name': 'Beta Rule',
          source_grouping: { env: 'staging' },
        }),
      ];

      const tree = buildEpisodeGroupTree(
        episodes,
        ['rule', 'source', 'data.env', 'data.ignored'],
        context
      );

      expect(tree.map((n) => ({ label: n.label, count: n.count }))).toEqual([
        { label: 'Beta Rule', count: 3 },
        { label: 'Alpha Rule', count: 1 },
      ]);

      const betaNode = tree[0];
      expect(betaNode.level).toBe(0);
      expect(betaNode.episodes).toEqual([]);
      expect(betaNode.children.map((c) => ({ label: c.label, count: c.count }))).toEqual([
        { label: 'Universal', count: 2 },
        { label: 'Classic', count: 1 },
      ]);

      const universalEnvLeaf = betaNode.children[0].children[0];
      expect(universalEnvLeaf.level).toBe(2);
      expect(universalEnvLeaf.label).toBe('prod');
      expect(universalEnvLeaf.children).toEqual([]);
      expect(universalEnvLeaf.episodes.map((ep) => ep['episode.id'])).toEqual(['ep-2', 'ep-3']);
    });

    it('sorts null group normally by alert count descending alongside non-null groups', () => {
      const context: EpisodeGroupingContext = { rulesCache: {} };
      const episodes = [
        makeEpisode({ 'episode.id': '1', episode_data: JSON.stringify({ region: 'eu' }) }),
        makeEpisode({ 'episode.id': '2' }),
        makeEpisode({ 'episode.id': '3' }),
        makeEpisode({ 'episode.id': '4' }),
      ];

      const tree = buildEpisodeGroupTree(episodes, ['data.region'], context);

      expect(tree.map((n) => ({ label: n.label, count: n.count, isNull: n.isNullGroup }))).toEqual([
        { label: NULL_GROUP_LABEL, count: 3, isNull: true },
        { label: 'eu', count: 1, isNull: undefined },
      ]);
    });
  });
});
