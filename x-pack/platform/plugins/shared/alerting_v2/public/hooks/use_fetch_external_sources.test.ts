/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import type { ExternalSourceResponse } from '@kbn/alerting-v2-schemas';
import { ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH } from '../constants';
import { fetchExternalSources } from './use_fetch_external_sources';

const externalSource = (id: string): ExternalSourceResponse => ({
  id,
  type: 'datadog',
  kind: 'alert',
  metadata: { name: `Source ${id}` },
  connector_id: `connector-${id}`,
  version: 1,
  created_by: null,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_by: null,
  updated_at: '2026-01-01T00:00:00.000Z',
});

describe('fetchExternalSources', () => {
  it('maps the external sources to list items', async () => {
    const http = httpServiceMock.createStartContract();
    http.get.mockResolvedValue({ items: [externalSource('1')], total: 1, page: 1, per_page: 100 });

    await expect(fetchExternalSources(http)).resolves.toEqual([
      {
        id: '1',
        name: 'Source 1',
        type: 'datadog',
        kind: 'alert',
        description: undefined,
        tags: [],
        routingTags: [],
        connectorId: 'connector-1',
      },
    ]);
    expect(http.get).toHaveBeenCalledTimes(1);
    expect(http.get).toHaveBeenCalledWith(ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH, {
      query: { page: 1, per_page: 100, sort_field: 'name', sort_order: 'asc' },
    });
  });

  it('maps the description, tags and routing tags of an external source', async () => {
    const http = httpServiceMock.createStartContract();
    http.get.mockResolvedValue({
      items: [
        {
          ...externalSource('1'),
          metadata: {
            name: 'Source 1',
            description: 'Owned by SRE',
            tags: ['prod'],
            routing_tags: ['sre'],
          },
        },
      ],
      total: 1,
      page: 1,
      per_page: 100,
    });

    const [source] = await fetchExternalSources(http);

    expect(source).toMatchObject({
      description: 'Owned by SRE',
      tags: ['prod'],
      routingTags: ['sre'],
    });
  });

  it('returns an empty list when there are no external sources', async () => {
    const http = httpServiceMock.createStartContract();
    http.get.mockResolvedValue({ items: [], total: 0, page: 1, per_page: 100 });

    await expect(fetchExternalSources(http)).resolves.toEqual([]);
    expect(http.get).toHaveBeenCalledTimes(1);
  });

  it('reads every page until the total is reached', async () => {
    const http = httpServiceMock.createStartContract();
    http.get
      .mockResolvedValueOnce({
        items: [externalSource('1'), externalSource('2')],
        total: 3,
        page: 1,
        per_page: 100,
      })
      .mockResolvedValueOnce({ items: [externalSource('3')], total: 3, page: 2, per_page: 100 });

    const sources = await fetchExternalSources(http);

    expect(sources.map(({ id }) => id)).toEqual(['1', '2', '3']);
    expect(http.get).toHaveBeenCalledTimes(2);
    expect(http.get).toHaveBeenLastCalledWith(ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH, {
      query: { page: 2, per_page: 100, sort_field: 'name', sort_order: 'asc' },
    });
  });

  it('stops on an empty page even when the total is not reached', async () => {
    const http = httpServiceMock.createStartContract();
    http.get
      .mockResolvedValueOnce({ items: [externalSource('1')], total: 2, page: 1, per_page: 100 })
      .mockResolvedValueOnce({ items: [], total: 2, page: 2, per_page: 100 });

    await expect(fetchExternalSources(http)).resolves.toHaveLength(1);
    expect(http.get).toHaveBeenCalledTimes(2);
  });
});
