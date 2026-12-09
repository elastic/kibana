/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RequestHandlerContext, SavedObjectsUpdateOptions } from '@kbn/core/server';
import type { VisualizationSavedObjectAttributes } from '@kbn/visualizations-plugin/common';
import { coreMock, httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { registerUpdateLegacyVisualizationRoute } from './register_update_legacy_visualization_route';

const FILTER_REF_NAME = 'kibanaSavedObjectMeta.searchSourceJSON.filter[0].meta.index';
const INDEX_REF_NAME = 'kibanaSavedObjectMeta.searchSourceJSON.index';

describe('update legacy visualization route', () => {
  const setup = ({
    flagEnabled = true,
    visType = 'vega',
  }: { flagEnabled?: boolean; visType?: string } = {}) => {
    const router = coreMock.createSetup().http.createRouter();
    const logger = loggingSystemMock.createLogger();
    registerUpdateLegacyVisualizationRoute(router.versioned, undefined, logger);
    const [config, handler] = (router.versioned.put as jest.Mock).mock.results[0].value.addVersion
      .mock.calls[0];

    const coreContext = coreMock.createRequestHandlerContext();
    coreContext.featureFlags.getBooleanValue.mockResolvedValue(flagEnabled);
    const { client } = coreContext.savedObjects;
    client.get.mockResolvedValue({
      id: 'legacy-vis',
      type: 'visualization',
      attributes: {
        title: 'Old title',
        description: 'Old description',
        visState: JSON.stringify({
          title: 'Old title',
          type: visType,
          aggs: [],
          params: { spec: '{ mark: point }' },
        }),
        uiStateJSON: '{"vis":{"legendOpen":false}}',
        savedSearchRefName: 'search_0',
        kibanaSavedObjectMeta: {
          searchSourceJSON: JSON.stringify({
            indexRefName: INDEX_REF_NAME,
            query: { query: 'old', language: 'kuery' },
            filter: [{ meta: { indexRefName: FILTER_REF_NAME }, query: { match_all: {} } }],
          }),
        },
      },
      references: [
        { name: INDEX_REF_NAME, type: 'index-pattern', id: 'search-data-view' },
        { name: FILTER_REF_NAME, type: 'index-pattern', id: 'old-filter-data-view' },
        { name: 'search_0', type: 'search', id: 'saved-search' },
        { name: 'tag-ref-tag-1', type: 'tag', id: 'tag-1' },
      ],
    });
    client.update.mockImplementation(async (type, id, attributes) => ({
      id,
      type,
      attributes,
      references: [],
    }));
    const ctx = {
      resolve: jest.fn(async () => ({ core: coreContext })),
    } as unknown as RequestHandlerContext;

    const request = async (body: Record<string, unknown>) => {
      const res = httpServerMock.createResponseFactory();
      await handler(
        ctx,
        httpServerMock.createKibanaRequest({ params: { id: 'legacy-vis' }, body }),
        res
      );
      return res;
    };

    const getUpdate = () => {
      const [type, id, attributes, options] = client.update.mock.calls[0];
      return {
        type,
        id,
        attributes: attributes as Required<VisualizationSavedObjectAttributes>,
        options: options as SavedObjectsUpdateOptions,
      };
    };

    return { config, request, client, getUpdate };
  };

  const body = {
    title: 'New title',
    description: 'New description',
    spec: { format: 'hjson', value: '{ mark: bar }' },
    query: { language: 'lucene', expression: 'bytes:>10' },
    filters: [
      {
        type: 'condition',
        data_view_id: 'new-filter-data-view',
        condition: { field: 'geo.dest', operator: 'is', value: 'US' },
      },
    ],
  };

  it('is not found when vega.legacyPanelReplacement is off', async () => {
    const { request, client } = setup({ flagEnabled: false });

    const res = await request(body);

    expect(res.notFound).toHaveBeenCalled();
    expect(client.get).not.toHaveBeenCalled();
    expect(client.update).not.toHaveBeenCalled();
  });

  it('is not found when the visualization is not Vega', async () => {
    const { request, client } = setup({ visType: 'markdown' });

    const res = await request(body);

    expect(res.customError).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 404 }));
    expect(client.update).not.toHaveBeenCalled();
  });

  it('replaces the title, description, spec, query and filters, and keeps the rest', async () => {
    const { request, client, getUpdate } = setup();

    const res = await request(body);

    expect(res.ok).toHaveBeenCalledWith({ body });
    expect(client.update).toHaveBeenCalledTimes(1);
    const { type, id, attributes, options } = getUpdate();
    expect(type).toBe('visualization');
    expect(id).toBe('legacy-vis');
    // Last write wins, like the legacy Visualize editor.
    expect(options).not.toHaveProperty('version');
    expect(attributes).toEqual({
      title: 'New title',
      description: 'New description',
      visState: expect.any(String),
      kibanaSavedObjectMeta: { searchSourceJSON: expect.any(String) },
    });
    expect(JSON.parse(attributes.visState)).toEqual({
      title: 'New title',
      type: 'vega',
      aggs: [],
      params: { spec: '{ mark: bar }' },
    });
    const searchSource = JSON.parse(attributes.kibanaSavedObjectMeta.searchSourceJSON ?? '');
    expect(searchSource).toEqual({
      indexRefName: INDEX_REF_NAME,
      query: { query: 'bytes:>10', language: 'lucene' },
      filter: [
        expect.objectContaining({
          meta: expect.objectContaining({ indexRefName: FILTER_REF_NAME, key: 'geo.dest' }),
        }),
      ],
    });
    expect(searchSource.filter[0].meta).not.toHaveProperty('index');
    expect(options?.references).toEqual(
      expect.arrayContaining([
        { name: INDEX_REF_NAME, type: 'index-pattern', id: 'search-data-view' },
        { name: 'search_0', type: 'search', id: 'saved-search' },
        { name: 'tag-ref-tag-1', type: 'tag', id: 'tag-1' },
        { name: FILTER_REF_NAME, type: 'index-pattern', id: 'new-filter-data-view' },
      ])
    );
    expect(options?.references).toHaveLength(4);
  });

  it('stores a JSON spec as text and clears the query and filters it was not given', async () => {
    const { request, getUpdate } = setup();

    await request({ title: 'New title', spec: { format: 'json', value: { mark: 'bar' } } });

    const { attributes, options } = getUpdate();
    expect(attributes.description).toBe('');
    expect(JSON.parse(JSON.parse(attributes.visState).params.spec)).toEqual({ mark: 'bar' });
    expect(JSON.parse(attributes.kibanaSavedObjectMeta.searchSourceJSON ?? '')).toEqual({
      indexRefName: INDEX_REF_NAME,
      query: { query: '', language: 'kuery' },
      filter: [],
    });
    expect(options?.references).not.toContainEqual(
      expect.objectContaining({ name: FILTER_REF_NAME })
    );
  });

  it('returns the stored content, without a filter it cannot convert or an empty query', async () => {
    const { request } = setup();

    const res = await request({
      title: 'New title',
      spec: { format: 'hjson', value: '{ mark: bar }' },
      filters: [
        body.filters[0],
        { type: 'condition', condition: { field: 'bytes', operator: 'unsupported', value: 1 } },
      ],
    });

    expect(res.ok).toHaveBeenCalledWith({
      body: {
        title: 'New title',
        spec: { format: 'hjson', value: '{ mark: bar }' },
        filters: [
          {
            type: 'condition',
            data_view_id: 'new-filter-data-view',
            condition: { field: 'geo.dest', operator: 'is', value: 'US' },
          },
        ],
      },
    });
  });

  it('validates the body with the vega limits and a bounded title', () => {
    const { config } = setup();
    const bodySchema = config.validate.request.body;

    expect(bodySchema.safeParse(body).success).toBe(true);
    expect(bodySchema.safeParse({ ...body, title: 'a'.repeat(1025) }).success).toBe(false);
    expect(
      bodySchema.safeParse({ ...body, spec: { format: 'hjson', value: 'a'.repeat(1_000_001) } })
        .success
    ).toBe(false);
    expect(
      bodySchema.safeParse({ ...body, filters: Array.from({ length: 101 }, () => body.filters[0]) })
        .success
    ).toBe(false);
    expect(bodySchema.safeParse({ ...body, tags: ['tag-1'] }).success).toBe(false);
  });
});
