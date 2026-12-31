/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import type { ExpressionsStart } from '@kbn/expressions-plugin/public';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/public';
import type { HttpStart } from '@kbn/core-http-browser';
import { useFetchEpisodeTagOptions } from './use_fetch_episode_tag_options';
import { fetchEpisodeTagOptions } from '../apis/fetch_episode_tag_options';
import { fetchRuleTagsSearch } from '../apis/fetch_rule_tags_search';
import { createTestEpisodeSource } from '../types/episode_data_source.mock';
import type { EpisodeDataSource } from '../types/episode_data_source';
import { EpisodeDataSourceProvider } from '../context/episode_data_source_context';
import { useSpaceId } from './use_space_id';

jest.mock('../apis/fetch_episode_tag_options');
jest.mock('../apis/fetch_rule_tags_search');
jest.mock('./use_space_id');

const mockFetchEpisodeTagOptions = jest.mocked(fetchEpisodeTagOptions);
const mockFetchRuleTagsSearch = jest.mocked(fetchRuleTagsSearch);
const mockUseSpaceId = jest.mocked(useSpaceId);
mockUseSpaceId.mockReturnValue('default');

const mockServices = {
  expressions: {} as ExpressionsStart,
  spaces: {} as SpacesPluginStart,
  http: {} as HttpStart,
};

const mockTimeRange = {
  from: '2024-01-01T00:00:00.000Z',
  to: '2024-01-02T00:00:00.000Z',
};

const sourceWithTags = (fetchTagOptions: EpisodeDataSource['fetchTagOptions']) =>
  createTestEpisodeSource({ fetchTagOptions });

const createWrapper = (dataSource?: EpisodeDataSource, queryV2Source = true) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => {
    const qcProvider = React.createElement(QueryClientProvider, { client: queryClient }, children);
    return dataSource || !queryV2Source
      ? React.createElement(EpisodeDataSourceProvider, { dataSource, queryV2Source }, qcProvider)
      : qcProvider;
  };
};

const renderTagOptions = (dataSource?: EpisodeDataSource, queryV2Source?: boolean) =>
  renderHook(
    () =>
      useFetchEpisodeTagOptions({
        services: mockServices,
        timeRange: mockTimeRange,
      }),
    { wrapper: createWrapper(dataSource, queryV2Source) }
  );

afterEach(() => {
  jest.clearAllMocks();
  mockUseSpaceId.mockReturnValue('default');
});

describe('useFetchEpisodeTagOptions', () => {
  it('returns v2 tags when no additional data source is supplied', async () => {
    mockFetchEpisodeTagOptions.mockResolvedValue([{ tags: 'prod' }, { tags: 'staging' }]);

    const { result } = renderTagOptions();

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.data?.tags).toEqual(['prod', 'staging']);
    expect(result.current.data?.isIncomplete).toBe(false);
  });

  it('merges source tags with v2 episode tags', async () => {
    mockFetchEpisodeTagOptions.mockResolvedValue([{ tags: 'prod' }]);

    const { result } = renderTagOptions(
      sourceWithTags(jest.fn().mockResolvedValue(['staging', 'infra']))
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.data?.tags).toEqual(expect.arrayContaining(['prod', 'staging', 'infra']));
    expect(result.current.data?.tags).toHaveLength(3);
  });

  it('deduplicates tags that appear in both the source and v2', async () => {
    mockFetchEpisodeTagOptions.mockResolvedValue([{ tags: 'prod' }, { tags: 'shared-tag' }]);

    const { result } = renderTagOptions(
      sourceWithTags(jest.fn().mockResolvedValue(['shared-tag', 'source-only']))
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.data?.tags).toEqual(['prod', 'shared-tag', 'source-only']);
  });

  it('returns v2-only tags when a source fetch fails', async () => {
    mockFetchEpisodeTagOptions.mockResolvedValue([{ tags: 'prod' }]);

    const { result } = renderTagOptions(
      sourceWithTags(jest.fn().mockRejectedValue(new Error('source failure')))
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.data).toEqual({ tags: ['prod'], isIncomplete: true });
    expect(result.current.isError).toBe(false);
  });

  it('returns source-only tags when the v2 fetch fails', async () => {
    mockFetchEpisodeTagOptions.mockRejectedValue(new Error('v2 failure'));

    const { result } = renderTagOptions(sourceWithTags(jest.fn().mockResolvedValue(['staging'])));

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.data).toEqual({ tags: ['staging'], isIncomplete: true });
    expect(result.current.isError).toBe(false);
  });

  it('skips the v2 fetch and returns source-only tags when queryV2Source is false', async () => {
    const { result } = renderTagOptions(
      sourceWithTags(jest.fn().mockResolvedValue(['staging'])),
      false
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(mockFetchEpisodeTagOptions).not.toHaveBeenCalled();
    expect(result.current.data?.tags).toEqual(['staging']);
  });

  it('skips additional data source that does not implement tag options', async () => {
    mockFetchEpisodeTagOptions.mockResolvedValue([{ tags: 'prod' }]);

    const { result } = renderTagOptions(createTestEpisodeSource());

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.data?.tags).toEqual(['prod']);
  });

  it('returns empty array when both v2 and additional data source return no tags', async () => {
    mockFetchEpisodeTagOptions.mockResolvedValue([]);

    const { result } = renderTagOptions(sourceWithTags(jest.fn().mockResolvedValue([])));

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.data?.tags).toEqual([]);
  });

  describe('with search text', () => {
    const renderSearch = (search: string, dataSource?: EpisodeDataSource) =>
      renderHook(
        () =>
          useFetchEpisodeTagOptions({
            services: mockServices,
            timeRange: mockTimeRange,
            search,
          }),
        { wrapper: createWrapper(dataSource) }
      );

    it('searches Universal alert and rule tags and the source tags with the trimmed text', async () => {
      mockFetchEpisodeTagOptions.mockResolvedValue([{ tags: 'prod-alert' }]);
      mockFetchRuleTagsSearch.mockResolvedValue(['prod-rule']);
      const fetchTagOptions = jest.fn().mockResolvedValue(['prod-classic']);

      const { result } = renderSearch(' prod ', sourceWithTags(fetchTagOptions));

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(result.current.data?.tags).toEqual(['prod-alert', 'prod-rule', 'prod-classic']);
      expect(mockFetchEpisodeTagOptions).toHaveBeenCalledWith(
        expect.objectContaining({ search: 'prod' })
      );
      expect(mockFetchRuleTagsSearch).toHaveBeenCalledWith(
        expect.objectContaining({ search: 'prod' })
      );
      expect(fetchTagOptions).toHaveBeenCalledWith(expect.objectContaining({ search: 'prod' }));
    });

    it('keeps Universal alert tags when the rule tag search fails', async () => {
      mockFetchEpisodeTagOptions.mockResolvedValue([{ tags: 'prod-alert' }]);
      mockFetchRuleTagsSearch.mockRejectedValue(new Error('rules unavailable'));

      const { result } = renderSearch('prod');

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(result.current.data).toEqual({ tags: ['prod-alert'], isIncomplete: true });
    });

    it('keeps Universal rule tags when the alert tag search fails', async () => {
      mockFetchEpisodeTagOptions.mockRejectedValue(new Error('esql unavailable'));
      mockFetchRuleTagsSearch.mockResolvedValue(['prod-rule']);

      const { result } = renderSearch('prod');

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(result.current.data).toEqual({ tags: ['prod-rule'], isIncomplete: true });
    });

    it('reports the search as incomplete when every Universal search fails', async () => {
      mockFetchEpisodeTagOptions.mockRejectedValue(new Error('esql unavailable'));
      mockFetchRuleTagsSearch.mockRejectedValue(new Error('rules unavailable'));
      const fetchTagOptions = jest.fn().mockResolvedValue(['prod-classic']);

      const { result } = renderSearch('prod', sourceWithTags(fetchTagOptions));

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(result.current.data).toEqual({ tags: ['prod-classic'], isIncomplete: true });
    });

    it('lists alert tags when the text is blank', async () => {
      mockFetchEpisodeTagOptions.mockResolvedValue([{ tags: 'prod' }]);

      const { result } = renderSearch('   ');

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(result.current.data?.tags).toEqual(['prod']);
      expect(mockFetchRuleTagsSearch).not.toHaveBeenCalled();
    });
  });
});
