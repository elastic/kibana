/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { QueryClient } from '@kbn/react-query';
import type { DataView } from '@kbn/data-views-plugin/common';
import { DataViewSource } from '@kbn/data-source';
import type { DataTableRecord } from '@kbn/discover-utils/types';
import type { FieldFormatsStart } from '@kbn/field-formats-plugin/public';
import type { FindRulesResponse } from '@kbn/alerting-v2-schemas';
import { DURATION_LOWER_BOUND_FIELD } from '@kbn/alerting-v2-common-queries';
import type { UserProfileWithAvatar } from '@kbn/user-profile-components';
import { ALERTING_V2_EPISODE_SOURCE_ID } from '../../constants';
import { CLASSIC_EPISODE_SOURCE_ID } from '../../classic_alerts/constants';
import { buildSeverityRegistry, toSeverityRegistryMap } from '../severity/severity_registry';
import { getUserProfileQueryKey } from '../user_profile_display';
import { createAlertsTableValueConverters } from './create_alerts_table_value_converters';

type Rule = FindRulesResponse['items'][number];

const makeRow = (flattened: Record<string, unknown>): DataTableRecord =>
  ({
    id: 'alert-1',
    flattened,
    raw: { _id: 'alert-1', _index: 'test', _source: flattened },
  }) as unknown as DataTableRecord;

const makeDataView = (formattedDuration = '5 minutes'): DataView =>
  ({
    id: 'episodes-data-view',
    getFieldByName: jest.fn((name: string) =>
      name === 'duration' ? { name: 'duration' } : undefined
    ),
    getFormatterForField: jest.fn(() => ({
      convertToText: jest.fn(() => formattedDuration),
    })),
  }) as unknown as DataView;

const makeRule = (overrides: Partial<Rule> = {}): Rule =>
  ({
    id: 'rule-1',
    metadata: {
      name: 'High CPU rule',
      tags: ['infra', 'cpu'],
    },
    ...overrides,
  }) as unknown as Rule;

const fieldFormats = {} as FieldFormatsStart;

describe('createAlertsTableValueConverters', () => {
  const severityRegistryMap = toSeverityRegistryMap(
    buildSeverityRegistry([
      {
        value: 'emergency',
        label: 'Emergency',
        color: 'danger',
        sortRank: 100,
      },
    ])
  );

  const createConverters = ({
    rulesCache = {},
    alertSources,
    queryClient = new QueryClient(),
    sourceDataViewsByRule,
  }: {
    rulesCache?: Record<string, Rule>;
    alertSources?: Array<{ id: string; label: string }>;
    queryClient?: QueryClient;
    sourceDataViewsByRule?: Map<string, DataView>;
  } = {}) =>
    createAlertsTableValueConverters({
      rulesCache,
      severityRegistryMap,
      alertSources,
      queryClient,
      sourceDataViewsByRule,
    });

  describe('episode.status', () => {
    it('returns the display badge label for known statuses', () => {
      const converters = createConverters();
      const dataView = makeDataView();

      expect(
        converters['episode.status']({
          row: makeRow({ 'episode.status': 'active' }),
          columnId: 'episode.status',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toBe('Active');

      expect(
        converters['episode.status']({
          row: makeRow({ 'episode.status': 'inactive' }),
          columnId: 'episode.status',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toBe('Inactive');
    });

    it('returns Unknown when status is missing or unrecognized', () => {
      const converters = createConverters();
      const dataView = makeDataView();

      expect(
        converters['episode.status']({
          row: makeRow({}),
          columnId: 'episode.status',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toBe('Unknown');

      expect(
        converters['episode.status']({
          row: makeRow({ 'episode.status': 'unexpected-status' }),
          columnId: 'episode.status',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toBe('Unknown');
    });
  });

  describe('alerting_source', () => {
    it('returns connector source name for externally ingested alerts', () => {
      const converters = createConverters();

      expect(
        converters.alerting_source({
          row: makeRow({ source: 'zabbix', source_id: ALERTING_V2_EPISODE_SOURCE_ID }),
          columnId: 'alerting_source',
          dataSource: new DataViewSource(makeDataView()),
          fieldFormats,
        })
      ).toBe('zabbix');
    });

    it('returns Universal, Classic, or custom additional source label', () => {
      const converters = createConverters({
        alertSources: [{ id: 'security', label: 'Elastic Security' }],
      });
      const dataView = makeDataView();

      expect(
        converters.alerting_source({
          row: makeRow({ source: 'internal', source_id: ALERTING_V2_EPISODE_SOURCE_ID }),
          columnId: 'alerting_source',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toBe('Universal');

      expect(
        converters.alerting_source({
          row: makeRow({ source_id: CLASSIC_EPISODE_SOURCE_ID }),
          columnId: 'alerting_source',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toBe('Classic');

      expect(
        converters.alerting_source({
          row: makeRow({ source_id: 'security' }),
          columnId: 'alerting_source',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toBe('Elastic Security');
    });
  });

  describe('severity', () => {
    it('returns the registry label for built-in and extension severities case-insensitively', () => {
      const converters = createConverters();
      const dataView = makeDataView();

      expect(
        converters.severity({
          row: makeRow({ severity: 'HIGH' }),
          columnId: 'severity',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toBe('High');

      expect(
        converters.severity({
          row: makeRow({ severity: 'emergency' }),
          columnId: 'severity',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toBe('Emergency');
    });

    it('returns undefined when severity is missing or unrecognized', () => {
      const converters = createConverters();
      const dataView = makeDataView();

      expect(
        converters.severity({
          row: makeRow({}),
          columnId: 'severity',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toBeUndefined();

      expect(
        converters.severity({
          row: makeRow({ severity: 'nonexistent' }),
          columnId: 'severity',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toBeUndefined();
    });
  });

  describe('rule.id', () => {
    it('returns cached rule name when present in rulesCache', () => {
      const converters = createConverters({ rulesCache: { 'rule-1': makeRule() } });

      expect(
        converters['rule.id']({
          row: makeRow({ 'rule.id': 'rule-1' }),
          columnId: 'rule.id',
          dataSource: new DataViewSource(makeDataView()),
          fieldFormats,
        })
      ).toBe('High CPU rule');
    });

    it('falls back to episode_data.rule_name, then rule.name, then full rule ID', () => {
      const converters = createConverters();
      const dataView = makeDataView();

      expect(
        converters['rule.id']({
          row: makeRow({
            'rule.id': 'rule-missing',
            'rule.name': 'Event rule name',
            episode_data: JSON.stringify({ rule_name: 'Alert data rule name' }),
          }),
          columnId: 'rule.id',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toBe('Alert data rule name');

      expect(
        converters['rule.id']({
          row: makeRow({
            'rule.id': 'rule-missing',
            'rule.name': 'Event rule name',
          }),
          columnId: 'rule.id',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toBe('Event rule name');

      expect(
        converters['rule.id']({
          row: makeRow({ 'rule.id': 'rule-deleted-123456' }),
          columnId: 'rule.id',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toBe('rule-deleted-123456');

      expect(
        converters['rule.id']({
          row: makeRow({}),
          columnId: 'rule.id',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toBeUndefined();
    });
  });

  describe('duration', () => {
    it('formats duration and prefixes lower-bound durations with ≥', () => {
      const converters = createConverters();
      const dataView = makeDataView('5 minutes');

      expect(
        converters.duration({
          row: makeRow({ duration: 300_000 }),
          columnId: 'duration',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toBe('5 minutes');

      expect(
        converters.duration({
          row: makeRow({ duration: 300_000, [DURATION_LOWER_BOUND_FIELD]: true }),
          columnId: 'duration',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toBe('≥ 5 minutes');

      expect(
        converters.duration({
          row: makeRow({}),
          columnId: 'duration',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toBeUndefined();
    });
  });

  describe('reason', () => {
    it('returns non-empty reason string and undefined otherwise', () => {
      const converters = createConverters();
      const dataView = makeDataView();

      expect(
        converters.reason({
          row: makeRow({ reason: 'CPU exceeded 90%' }),
          columnId: 'reason',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toBe('CPU exceeded 90%');

      expect(
        converters.reason({
          row: makeRow({ reason: '' }),
          columnId: 'reason',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toBeUndefined();
    });
  });

  describe('tags and rule_tags', () => {
    it('returns alert tags from last_tags and rule tags from rulesCache', () => {
      const converters = createConverters({ rulesCache: { 'rule-1': makeRule() } });
      const dataView = makeDataView();

      expect(
        converters.tags({
          row: makeRow({ last_tags: ['prod', 'us-east'] }),
          columnId: 'tags',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toEqual(['prod', 'us-east']);

      expect(
        converters.tags({
          row: makeRow({ last_tags: [] }),
          columnId: 'tags',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toBeUndefined();

      expect(
        converters.rule_tags({
          row: makeRow({ 'rule.id': 'rule-1' }),
          columnId: 'rule_tags',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toEqual(['infra', 'cpu']);

      expect(
        converters.rule_tags({
          row: makeRow({ 'rule.id': 'unknown-rule' }),
          columnId: 'rule_tags',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toBeUndefined();
    });
  });

  describe('assignees', () => {
    it('returns cached user display name when available and falls back to uid', () => {
      const queryClient = new QueryClient();
      const cachedProfile = [
        {
          uid: 'u_alice',
          user: { username: 'alice', full_name: 'Alice Smith', email: 'alice@example.com' },
        },
      ] as unknown as UserProfileWithAvatar[];
      queryClient.setQueryData(getUserProfileQueryKey('u_alice'), cachedProfile);

      const converters = createConverters({ queryClient });
      const dataView = makeDataView();

      expect(
        converters.assignees({
          row: makeRow({ last_assignee_uid: 'u_alice' }),
          columnId: 'assignees',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toBe('Alice Smith');

      expect(
        converters.assignees({
          row: makeRow({ last_assignee_uid: 'u_uncached' }),
          columnId: 'assignees',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toBe('u_uncached');

      expect(
        converters.assignees({
          row: makeRow({}),
          columnId: 'assignees',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toBeUndefined();
    });
  });

  describe('suppressed', () => {
    it('returns maintenance window label when maintenance_window_ids is non-empty', () => {
      const converters = createConverters();
      const dataView = makeDataView();

      expect(
        converters.suppressed({
          row: makeRow({ maintenance_window_ids: ['mw-1'] }),
          columnId: 'suppressed',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toBe('Suppressed by maintenance window');

      expect(
        converters.suppressed({
          row: makeRow({ maintenance_window_ids: [] }),
          columnId: 'suppressed',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toBeUndefined();
    });
  });

  describe('grouping', () => {
    it('returns non-empty formatted grouping values for Universal alerts using sourceDataViewsByRule', () => {
      const rule = makeRule({
        grouping: { fields: ['host.name', 'event.duration', 'empty.field'] },
      } as Partial<Rule>);
      const sourceDataView = {
        getFieldByName: jest.fn((name: string) =>
          name === 'event.duration' ? { name: 'event.duration' } : undefined
        ),
        getFormatterForField: jest.fn(() => ({
          convertToText: jest.fn(() => '250 ms'),
        })),
      } as unknown as DataView;

      const converters = createConverters({
        rulesCache: { 'rule-1': rule },
        sourceDataViewsByRule: new Map([['rule-1', sourceDataView]]),
      });

      expect(
        converters.grouping({
          row: makeRow({
            'rule.id': 'rule-1',
            episode_data: JSON.stringify({
              host: { name: 'web-01' },
              event: { duration: 250 },
              empty: { field: '   ' },
            }),
          }),
          columnId: 'grouping',
          dataSource: new DataViewSource(makeDataView()),
          fieldFormats,
        })
      ).toEqual(['web-01', '250 ms']);
    });

    it('returns source_grouping values for Classic/source alerts and undefined when empty', () => {
      const converters = createConverters();
      const dataView = makeDataView();

      expect(
        converters.grouping({
          row: makeRow({
            source_id: CLASSIC_EPISODE_SOURCE_ID,
            source_grouping: { 'host.name': 'db-01', env: 'prod', empty: '' },
          }),
          columnId: 'grouping',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toEqual(['db-01', 'prod']);

      expect(
        converters.grouping({
          row: makeRow({ 'rule.id': 'rule-1' }),
          columnId: 'grouping',
          dataSource: new DataViewSource(dataView),
          fieldFormats,
        })
      ).toBeUndefined();
    });
  });
});
