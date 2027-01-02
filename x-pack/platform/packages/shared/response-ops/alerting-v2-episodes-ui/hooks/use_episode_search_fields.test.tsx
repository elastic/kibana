/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { ALERTING_V2_INTERNAL_SUGGESTIONS_RULE_EVENT_FIELDS_API_PATH } from '@kbn/alerting-v2-constants';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { EpisodeDataSourceProvider } from '../context/episode_data_source_context';
import type { EpisodeSearchField } from '../types/episode_data_source';
import { createTestEpisodeSource } from '../types/episode_data_source.mock';
import { createQueryClientWrapper, createTestQueryClient } from './test_utils';
import { useEpisodeSearchFields } from './use_episode_search_fields';

const makeField = (name: string, type: string, aggregatable: boolean): EpisodeSearchField => ({
  name,
  type,
  esTypes: [type === 'string' ? 'keyword' : type],
  searchable: true,
  aggregatable,
});

describe('useEpisodeSearchFields', () => {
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

  it('fetches v2 rule event fields and additional source search fields', async () => {
    const http = httpServiceMock.createStartContract();
    http.get.mockResolvedValue(['data.host.name', 'data.service.name']);

    const additionalFields = [
      makeField('kibana.alert.severity', 'string', true),
      makeField('kibana.alert.grouping.env', 'string', true),
    ];
    const fetchSearchFields = jest.fn().mockResolvedValue(additionalFields);
    const dataSource = createTestEpisodeSource({ fetchSearchFields });

    const baseWrapper = createQueryClientWrapper(queryClient);
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <EpisodeDataSourceProvider dataSource={dataSource}>
        {baseWrapper({ children })}
      </EpisodeDataSourceProvider>
    );

    const { result } = renderHook(() => useEpisodeSearchFields({ http }), { wrapper });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
      expect(result.current.dataFieldNames).toEqual(['data.host.name', 'data.service.name']);
      expect(result.current.additionalSourceFields).toEqual(additionalFields);
    });

    expect(http.get).toHaveBeenCalledWith(
      ALERTING_V2_INTERNAL_SUGGESTIONS_RULE_EVENT_FIELDS_API_PATH,
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
    expect(fetchSearchFields).toHaveBeenCalledTimes(1);
  });

  it('skips both fetches when disabled', () => {
    const http = httpServiceMock.createStartContract();
    const fetchSearchFields = jest.fn().mockResolvedValue([makeField('host.ip', 'ip', true)]);
    const dataSource = createTestEpisodeSource({ fetchSearchFields });

    const baseWrapper = createQueryClientWrapper(queryClient);
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <EpisodeDataSourceProvider dataSource={dataSource}>
        {baseWrapper({ children })}
      </EpisodeDataSourceProvider>
    );

    const { result } = renderHook(() => useEpisodeSearchFields({ http, enabled: false }), {
      wrapper,
    });

    expect(result.current.isLoading).toBe(false);
    expect(result.current.dataFieldNames).toEqual([]);
    expect(result.current.additionalSourceFields).toEqual([]);
    expect(http.get).not.toHaveBeenCalled();
    expect(fetchSearchFields).not.toHaveBeenCalled();
  });

  it('skips v2 field fetch when queryV2Source is false', async () => {
    const http = httpServiceMock.createStartContract();
    const fetchSearchFields = jest.fn().mockResolvedValue([makeField('host.ip', 'ip', true)]);
    const dataSource = createTestEpisodeSource({ fetchSearchFields });

    const baseWrapper = createQueryClientWrapper(queryClient);
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <EpisodeDataSourceProvider dataSource={dataSource} queryV2Source={false}>
        {baseWrapper({ children })}
      </EpisodeDataSourceProvider>
    );

    const { result } = renderHook(() => useEpisodeSearchFields({ http }), { wrapper });

    await waitFor(() => expect(result.current.additionalSourceFields).toHaveLength(1));

    expect(http.get).not.toHaveBeenCalled();
    expect(result.current.dataFieldNames).toEqual([]);
  });

  it('silently caches empty list on 403 and rethrows other errors so subsequent mounts retry', async () => {
    const warnSpy = jest.spyOn(window.console, 'warn').mockImplementation(() => {});
    const http = httpServiceMock.createStartContract();
    http.get.mockRejectedValue(
      Object.assign(new Error('Forbidden'), { response: { status: 403 } })
    );

    const recoveredFields = [makeField('host.ip', 'ip', true)];
    const fetchSearchFields = jest
      .fn()
      .mockRejectedValueOnce(new Error('Server error'))
      .mockResolvedValueOnce(recoveredFields);
    const dataSource = createTestEpisodeSource({ fetchSearchFields });

    const baseWrapper = createQueryClientWrapper(queryClient);
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <EpisodeDataSourceProvider dataSource={dataSource}>
        {baseWrapper({ children })}
      </EpisodeDataSourceProvider>
    );

    const { result, unmount } = renderHook(() => useEpisodeSearchFields({ http }), { wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.dataFieldNames).toEqual([]);
    expect(result.current.additionalSourceFields).toEqual([]);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      'Failed to load additional alert search fields.',
      expect.any(Error)
    );

    unmount();

    const { result: remounted } = renderHook(() => useEpisodeSearchFields({ http }), { wrapper });

    await waitFor(() => expect(remounted.current.additionalSourceFields).toEqual(recoveredFields));
    expect(http.get).toHaveBeenCalledTimes(1);
    expect(fetchSearchFields).toHaveBeenCalledTimes(2);
    warnSpy.mockRestore();
  });
});
