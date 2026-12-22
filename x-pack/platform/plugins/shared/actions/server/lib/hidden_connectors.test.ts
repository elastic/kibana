/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  elasticsearchServiceMock,
  httpServerMock,
  securityServiceMock,
} from '@kbn/core/server/mocks';
import { getExcludedConnectorIds } from './hidden_connectors';

const VISIBLE = { term: { 'acl.general.access': 'edit' } };

const hit = (id: string) => ({ _index: '.kibana_alerting_cases', _id: `action:${id}`, sort: [id] });

const mockPages = (
  esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>,
  pages: string[][]
) => {
  esClient.openPointInTime.mockResponse({ id: 'pit', _shards: {} as never });
  for (const page of pages) {
    esClient.search.mockResponseOnce({
      took: 1,
      timed_out: false,
      _shards: {} as never,
      pit_id: 'pit',
      hits: { hits: page.map(hit) },
    });
  }
};

describe('getExcludedConnectorIds', () => {
  const setup = ({
    enabled = true,
    enforced = true,
  }: { enabled?: boolean; enforced?: boolean } = {}) => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    const securityService = securityServiceMock.createStart();
    const scoped = { ...securityServiceMock.createScopedOls(), enabled: enforced };
    const ols = securityServiceMock.createOls();
    ols.asScoped.mockReturnValue(scoped);
    securityService.authz.ols = enabled ? ols : null;
    scoped.getReadFilter.mockResolvedValue(VISIBLE);
    const context = {
      request: httpServerMock.createKibanaRequest(),
      securityService,
      spaces: { getSpaceId: jest.fn().mockReturnValue('request-space') },
      esClient,
    };
    return { context, esClient, scoped };
  };

  it('returns no exclusions while object-level security is disabled', async () => {
    const { context, esClient, scoped } = setup({ enabled: false });

    await expect(getExcludedConnectorIds(context, {})).resolves.toBeUndefined();
    expect(scoped.getReadFilter).not.toHaveBeenCalled();
    expect(esClient.openPointInTime).not.toHaveBeenCalled();
  });

  it('returns no exclusions when object-level security is not enforced for the request', async () => {
    const { context, esClient, scoped } = setup({ enforced: false });

    await expect(getExcludedConnectorIds(context, {})).resolves.toBeUndefined();
    expect(scoped.getReadFilter).not.toHaveBeenCalled();
    expect(esClient.openPointInTime).not.toHaveBeenCalled();
  });

  it('excludes nothing without a read when the caller can view every connector', async () => {
    const { context, esClient, scoped } = setup();
    scoped.getReadFilter.mockResolvedValue(undefined);

    await expect(getExcludedConnectorIds(context, {})).resolves.toEqual([]);
    expect(esClient.openPointInTime).not.toHaveBeenCalled();
  });

  it('excludes the connectors outside the read filter, read page by page', async () => {
    const { context, esClient, scoped } = setup();
    const firstPage = Array.from({ length: 1000 }, (_, index) => `c${index}`);
    mockPages(esClient, [firstPage, ['last']]);

    const ids = await getExcludedConnectorIds(context, { namespaces: ['a', 'b'] });

    expect(ids).toEqual([...firstPage, 'last']);
    expect(scoped.getReadFilter).toHaveBeenCalledWith({ type: 'action', spaceIds: ['a', 'b'] });
    expect(esClient.search).toHaveBeenCalledTimes(2);
    expect(esClient.search.mock.calls[0][0]).toMatchObject({
      query: {
        bool: {
          filter: [{ term: { type: 'action' } }, { terms: { namespaces: ['a', 'b'] } }],
          must_not: [VISIBLE],
        },
      },
      _source: false,
      allow_partial_search_results: false,
    });
    expect(esClient.search.mock.calls[1][0]).toMatchObject({ search_after: ['c999'] });
    expect(esClient.closePointInTime).toHaveBeenCalledWith({ id: 'pit' });
  });

  it('decides in the requested spaces, else the context space, else the request space', async () => {
    const { context, esClient, scoped } = setup();
    mockPages(esClient, [[], [], []]);

    await getExcludedConnectorIds(context, { namespaces: [undefined, 'other'] });
    await getExcludedConnectorIds({ ...context, spaceId: 'context-space' }, {});
    await getExcludedConnectorIds(context, { namespaces: [] });

    expect(scoped.getReadFilter.mock.calls).toEqual([
      [{ type: 'action', spaceIds: ['default', 'other'] }],
      [{ type: 'action', spaceIds: ['context-space'] }],
      [{ type: 'action', spaceIds: ['request-space'] }],
    ]);
  });

  it('throws when the read filter fails, without reading connectors', async () => {
    const { context, esClient, scoped } = setup();
    scoped.getReadFilter.mockRejectedValue(new Error('read filter failed'));

    await expect(getExcludedConnectorIds(context, {})).rejects.toThrow('read filter failed');
    expect(esClient.openPointInTime).not.toHaveBeenCalled();
  });

  it('throws when the connector read fails, and still closes the point in time', async () => {
    const { context, esClient } = setup();
    esClient.openPointInTime.mockResponse({ id: 'pit', _shards: {} as never });
    esClient.search.mockRejectedValueOnce(new Error('search failed'));

    await expect(getExcludedConnectorIds(context, {})).rejects.toThrow('search failed');
    expect(esClient.closePointInTime).toHaveBeenCalledWith({ id: 'pit' });
  });

  it.each([
    ['a shard fails', { timed_out: false, failed: 1 }],
    ['the search times out', { timed_out: true, failed: 0 }],
  ])('throws on a partial page when %s', async (_, { timed_out: timedOut, failed }) => {
    const { context, esClient } = setup();
    esClient.openPointInTime.mockResponse({ id: 'pit', _shards: {} as never });
    esClient.search.mockResponseOnce({
      took: 1,
      timed_out: timedOut,
      _shards: { total: 2, successful: 2 - failed, skipped: 0, failed },
      pit_id: 'pit',
      hits: { hits: [hit('partial')] },
    });

    await expect(getExcludedConnectorIds(context, {})).rejects.toThrow(
      'Failed to read every connector that the caller cannot view.'
    );
    expect(esClient.closePointInTime).toHaveBeenCalledWith({ id: 'pit' });
  });
});
