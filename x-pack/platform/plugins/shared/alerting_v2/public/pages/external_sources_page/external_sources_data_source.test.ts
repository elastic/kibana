/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import type { FindExternalSourcesResponse } from '@kbn/alerting-v2-schemas';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { notificationServiceMock } from '@kbn/core-notifications-browser-mocks';
import { ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH } from '../../constants';
import {
  toFindExternalSourcesQuery,
  useExternalSourcesDataSource,
} from './external_sources_data_source';

const mockHttp = httpServiceMock.createStartContract();
const mockNotifications = notificationServiceMock.createStartContract();

jest.mock('@kbn/core-di-browser', () => ({
  CoreStart: (key: string) => key,
  useService: (token: string) => (token === 'http' ? mockHttp : mockNotifications),
}));

const firstPage = { index: 0, size: 25 };

const response: FindExternalSourcesResponse = {
  items: [
    {
      id: 'source-1',
      type: 'datadog',
      kind: 'alert',
      metadata: { name: 'Production Datadog' },
      connector_id: 'connector-1',
      version: 1,
      created_by: null,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_by: null,
      updated_at: '2026-01-01T00:00:00.000Z',
    },
  ],
  total: 30,
  page: 1,
  per_page: 25,
};

describe('toFindExternalSourcesQuery', () => {
  it('maps the zero-based page index onto the one-based API page', () => {
    expect(toFindExternalSourcesQuery({ searchQuery: '', page: { index: 2, size: 10 } })).toEqual({
      page: 3,
      per_page: 10,
    });
  });

  it('sends the trimmed search text and omits a blank one', () => {
    expect(toFindExternalSourcesQuery({ searchQuery: '  prod ', page: firstPage })).toEqual({
      page: 1,
      per_page: 25,
      search: 'prod',
    });
    expect(toFindExternalSourcesQuery({ searchQuery: '   ', page: firstPage })).not.toHaveProperty(
      'search'
    );
  });

  it('sends a sort on the name', () => {
    expect(
      toFindExternalSourcesQuery({
        searchQuery: '',
        sort: { field: 'name', direction: 'desc' },
        page: firstPage,
      })
    ).toMatchObject({ sort_field: 'name', sort_order: 'desc' });
  });

  it('drops a sort on a field the API cannot sort by', () => {
    const query = toFindExternalSourcesQuery({
      searchQuery: '',
      sort: { field: 'updatedAt', direction: 'asc' },
      page: firstPage,
    });
    expect(query).not.toHaveProperty('sort_field');
    expect(query).not.toHaveProperty('sort_order');
  });
});

describe('useExternalSourcesDataSource', () => {
  const findItems = (signal?: AbortSignal) => {
    const { result } = renderHook(() => useExternalSourcesDataSource());
    return result.current.findItems({
      searchQuery: 'prod',
      filters: {},
      sort: { field: 'name', direction: 'asc' },
      page: firstPage,
      signal,
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('reads one page from the list API and maps it to Content List rows', async () => {
    mockHttp.get.mockResolvedValue(response);
    const { signal } = new AbortController();

    const result = await findItems(signal);

    expect(mockHttp.get).toHaveBeenCalledWith(ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH, {
      query: { page: 1, per_page: 25, search: 'prod', sort_field: 'name', sort_order: 'asc' },
      signal,
    });
    expect(result).toEqual({
      items: [
        {
          id: 'source-1',
          title: 'Production Datadog',
          description: undefined,
          source: {
            id: 'source-1',
            name: 'Production Datadog',
            type: 'datadog',
            kind: 'alert',
            description: undefined,
            tags: [],
            routingTags: [],
            connectorId: 'connector-1',
          },
        },
      ],
      total: 30,
    });
  });

  it('reports a failed request and rethrows it', async () => {
    const error = new Error('boom');
    mockHttp.get.mockRejectedValue(error);

    await expect(findItems()).rejects.toThrow('boom');
    expect(mockNotifications.toasts.addError).toHaveBeenCalledWith(error, {
      title: 'Failed to load external sources',
    });
  });

  it('does not report a request that was aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    mockHttp.get.mockRejectedValue(new Error('aborted'));

    await expect(findItems(controller.signal)).rejects.toThrow('aborted');
    expect(mockNotifications.toasts.addError).not.toHaveBeenCalled();
  });
});
