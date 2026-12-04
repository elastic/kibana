/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import type { HttpStart } from '@kbn/core-http-browser';
import { EpisodeDataSourceProvider } from '../context/episode_data_source_context';
import type { AlertEpisode } from '../queries/episodes_query';
import type { EpisodeDataSource, EpisodeSearchField } from '../types/episode_data_source';
import {
  buildEpisodeGroupableFields,
  useEpisodeGroupableFields,
} from './use_episode_groupable_fields';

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

const createWrapper = (dataSource?: EpisodeDataSource) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <EpisodeDataSourceProvider dataSource={dataSource}>{children}</EpisodeDataSourceProvider>
    </QueryClientProvider>
  );
};

describe('buildEpisodeGroupableFields', () => {
  it('merges v2 data.*, loaded episode data, classic grouping, and aggregatable classic fields', () => {
    const episodes: AlertEpisode[] = [
      {
        'episode.id': 'ep-1',
        source_grouping: { 'k8s.namespace': 'payments' },
      } as unknown as AlertEpisode,
      {
        'episode.id': 'ep-2',
        episode_data: JSON.stringify({
          cloud: { region: 'us-east-1' },
          tags: ['prod'],
          emptyValue: null,
          objectsOnly: [{ ignored: true }],
        }),
      } as unknown as AlertEpisode,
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
      makeField('source.ip', { type: 'ip', esTypes: ['ip'] }),
      makeField('event.duration', { type: 'number', esTypes: ['long'] }),
      makeField('@timestamp', { type: 'date', esTypes: ['date'] }),
      makeField('kibana.alert.flapping', { type: 'boolean', esTypes: ['boolean'] }),
      makeField('message', { aggregatable: false }),
    ];

    const fields = buildEpisodeGroupableFields({
      dataFieldNames: ['data.host.name', 'data.service.name'],
      additionalSourceFields,
      episodes,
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
    const fields = buildEpisodeGroupableFields({
      dataFieldNames: ['data.host.name.keyword'],
      additionalSourceFields: [makeField('kibana.alert.grouping.host.name.keyword')],
    });

    expect(fields).toEqual(['data.host.name']);
  });
});

describe('useEpisodeGroupableFields', () => {
  it('combines search fields and loaded episode_data', async () => {
    const http = {
      get: jest.fn().mockResolvedValue(['data.service.name']),
    } as unknown as HttpStart;

    const dataSource = {
      id: 'classic',
      fetchSearchFields: jest
        .fn()
        .mockResolvedValue([makeField('kibana.alert.rule.consumer'), makeField('service.name')]),
    } as unknown as EpisodeDataSource;

    const episodes = [
      {
        'episode.id': 'ep-older',
        episode_data: JSON.stringify({ region: 'eu-west-1' }),
      } as unknown as AlertEpisode,
    ];

    const { result } = renderHook(
      () =>
        useEpisodeGroupableFields({
          http,
          episodes,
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
});
