/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { ALERT_EPISODE_STATUS } from '@kbn/alerting-v2-schemas';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { EpisodeDataSourceProvider } from '../context/episode_data_source_context';
import type { AlertEpisode } from '../queries/episodes_query';
import type { EpisodeDataSource, EpisodeSearchField } from '../types/episode_data_source';
import { createTestEpisodeSource } from '../types/episode_data_source.mock';
import { createQueryClientWrapper, createTestQueryClient } from './test_utils';
import { buildAlertGroupableFields, useAlertGroupableFields } from './use_alert_groupable_fields';

const makeField = (
  name: string,
  overrides: Partial<EpisodeSearchField> = {}
): EpisodeSearchField => ({
  name,
  type: 'string',
  esTypes: ['keyword'],
  searchable: true,
  aggregatable: true,
  ...overrides,
});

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

describe('buildAlertGroupableFields', () => {
  it('merges universal data.*, loaded alert data, classic grouping, and aggregatable classic fields', () => {
    const alerts: AlertEpisode[] = [
      makeAlert({
        'episode.id': 'alert-1',
        source_grouping: { 'k8s.namespace': 'payments' },
      }),
      makeAlert({
        'episode.id': 'alert-2',
        episode_data: JSON.stringify({
          cloud: { region: 'us-east-1' },
          tags: ['prod'],
          emptyValue: null,
          objectsOnly: [{ ignored: true }],
        }),
      }),
    ];

    const additionalSourceFields: EpisodeSearchField[] = [
      makeField('host.name'),
      makeField('kibana.alert.rule.consumer'),
      makeField('kibana.alert.rule.consumer.keyword'),
      makeField('kibana.alert.reason.keyword'),
      makeField('kibana.alert.reason', { aggregatable: false, esTypes: ['text'] }),
      makeField('kibana.alert.rule.name'),
      makeField('kibana.alert.rule.uuid'),
      makeField('kibana.alert.instance.id'),
      makeField('kibana.alert.grouping.cluster.name'),
      makeField('kibana.alert.grouping.cluster', { type: 'object', aggregatable: false }),
      makeField('source.ip', { type: 'ip', esTypes: ['ip'] }),
      makeField('event.duration', { type: 'number', esTypes: ['long'] }),
      makeField('@timestamp', { type: 'date', esTypes: ['date'] }),
      makeField('kibana.alert.flapping', { type: 'boolean', esTypes: ['boolean'] }),
      makeField('message', { aggregatable: false }),
    ];

    const fields = buildAlertGroupableFields({
      dataFieldNames: ['data.host.name', 'data.service.name'],
      additionalSourceFields,
      alerts,
    });

    expect(fields).toEqual([
      'data.cloud.region',
      'data.cluster.name',
      'data.host.name',
      'data.k8s.namespace',
      'data.service.name',
      'data.tags',
      'kibana.alert.reason.keyword',
      'kibana.alert.rule.consumer',
      'source.ip',
    ]);
  });

  it('normalizes classic grouping fields and strips trailing .keyword from data fields', () => {
    const fields = buildAlertGroupableFields({
      dataFieldNames: ['data.host.name.keyword'],
      additionalSourceFields: [makeField('kibana.alert.grouping.host.name.keyword')],
      alerts: [
        makeAlert({
          source_grouping: { 'monitor.name.keyword': 'api-health' },
        }),
      ],
    });

    expect(fields).toEqual(['data.host.name', 'data.monitor.name']);
  });

  it('preserves nested data.* sub-paths inside loaded alert episode_data', () => {
    const fields = buildAlertGroupableFields({
      dataFieldNames: [],
      additionalSourceFields: [],
      alerts: [
        makeAlert({
          episode_data: JSON.stringify({ data: { region: 'us-east-1' } }),
        }),
      ],
    });

    expect(fields).toEqual(['data.data.region']);
  });
});

describe('useAlertGroupableFields', () => {
  let queryClient: ReturnType<typeof createTestQueryClient>;

  beforeEach(() => {
    jest.clearAllMocks();
    queryClient = createTestQueryClient({
      logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
    });
  });

  afterEach(() => {
    queryClient.clear();
  });

  const createWrapper = (dataSource?: EpisodeDataSource) => {
    const baseWrapper = createQueryClientWrapper(queryClient);
    return ({ children }: { children: React.ReactNode }) => (
      <EpisodeDataSourceProvider dataSource={dataSource}>
        {baseWrapper({ children })}
      </EpisodeDataSourceProvider>
    );
  };

  it('combines search fields and loaded episode_data', async () => {
    const http = httpServiceMock.createStartContract();
    http.get.mockResolvedValue(['data.service.name']);

    const fetchSearchFields = jest
      .fn()
      .mockResolvedValue([makeField('kibana.alert.rule.consumer'), makeField('service.name')]);
    const dataSource = createTestEpisodeSource({ id: 'classic', fetchSearchFields });

    const alerts = [
      makeAlert({
        'episode.id': 'alert-older',
        episode_data: JSON.stringify({ region: 'eu-west-1' }),
      }),
    ];

    const { result } = renderHook(
      () =>
        useAlertGroupableFields({
          http,
          alerts,
        }),
      { wrapper: createWrapper(dataSource) }
    );

    await waitFor(() => {
      expect(result.current.fields).toEqual([
        'data.region',
        'data.service.name',
        'kibana.alert.rule.consumer',
      ]);
    });
  });

  it('skips remote field queries when disabled while still returning loaded alert fields', () => {
    const http = httpServiceMock.createStartContract();
    const fetchSearchFields = jest
      .fn()
      .mockResolvedValue([makeField('kibana.alert.rule.consumer')]);
    const dataSource = createTestEpisodeSource({ id: 'classic', fetchSearchFields });

    const { result } = renderHook(
      () =>
        useAlertGroupableFields({
          http,
          alerts: [makeAlert({ episode_data: JSON.stringify({ env: 'prod' }) })],
          enabled: false,
        }),
      { wrapper: createWrapper(dataSource) }
    );

    expect(http.get).not.toHaveBeenCalled();
    expect(fetchSearchFields).not.toHaveBeenCalled();
    expect(result.current.isLoading).toBe(false);
    expect(result.current.fields).toEqual(['data.env']);
  });
});
