/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors as esErrors } from '@elastic/elasticsearch';
import { EsResourceType } from '@kbn/agent-builder-common';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { resolveResourceForEsqlWithSamplingStats } from './resolve_resource_for_esql_with_sampling_stats';

describe('resolveResourceForEsqlWithSamplingStats', () => {
  let esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;

  beforeEach(() => {
    jest.clearAllMocks();
    esClient = elasticsearchServiceMock.createElasticsearchClient();
  });

  it('resolves an external ES|QL dataset even though sampling (_search) is unsupported', async () => {
    // datasets are invisible to _resolve/index ...
    esClient.indices.resolveIndex.mockRejectedValue(
      new esErrors.ResponseError({ statusCode: 404 } as any)
    );
    // ... but discoverable via _query/dataset ...
    esClient.transport.request.mockResolvedValue({
      datasets: [
        { name: 'employees', data_source: 'local_minio', resource: 's3://my-bucket/*.csv' },
      ],
    });
    // ... with fields introspected via ES|QL ...
    esClient.esql.query.mockResolvedValue({
      columns: [{ name: 'first_name', type: 'keyword' }],
      values: [],
    });
    // ... and sampling via _search fails, which must NOT fail the whole resolution.
    esClient.search.mockRejectedValue(new esErrors.ResponseError({ statusCode: 404 } as any));

    const result = await resolveResourceForEsqlWithSamplingStats({
      resourceName: 'employees',
      esClient,
      includeDatasets: true,
    });

    expect(result.type).toBe(EsResourceType.dataset);
    expect(result.fields.map((f) => f.path)).toEqual(['first_name']);
  });

  it('resolves an ES|QL view without sampling via _search', async () => {
    esClient.indices.resolveIndex.mockRejectedValue(
      new esErrors.ResponseError({ statusCode: 404 } as any)
    );
    esClient.esql.getView.mockResolvedValue({
      views: [{ name: 'logs-proxy-parsed', query: 'FROM logs-* | KEEP status' }],
    } as never);
    esClient.esql.query.mockResolvedValue({
      columns: [{ name: 'status', type: 'integer' }],
      values: [],
    });
    esClient.search.mockRejectedValue(new esErrors.ResponseError({ statusCode: 404 } as any));

    const result = await resolveResourceForEsqlWithSamplingStats({
      resourceName: 'logs-proxy-parsed',
      esClient,
      includeViews: true,
    });

    expect(esClient.search).not.toHaveBeenCalled();
    expect(result.type).toBe(EsResourceType.view);
    expect(result.query).toBe('FROM logs-* | KEEP status');
    expect(result.fields.map((f) => f.path)).toEqual(['status']);
  });

  it('does not resolve datasets when includeDatasets is not set', async () => {
    esClient.indices.resolveIndex.mockRejectedValue(
      new esErrors.ResponseError({ statusCode: 404 } as any)
    );
    esClient.transport.request.mockResolvedValue({
      datasets: [
        { name: 'employees', data_source: 'local_minio', resource: 's3://my-bucket/*.csv' },
      ],
    });

    await expect(
      resolveResourceForEsqlWithSamplingStats({ resourceName: 'employees', esClient })
    ).rejects.toThrow("No resource found for 'employees'");
    expect(esClient.transport.request).not.toHaveBeenCalled();
  });

  it('samples the target in the routed projects', async () => {
    esClient.search.mockResolvedValue({ hits: { hits: [] } } as never);

    await resolveResourceForEsqlWithSamplingStats({
      resourceName: 'metrics-a',
      esClient,
      projectRouting: '_alias:_origin',
      resolve: async () => ({
        name: 'metrics-a',
        type: EsResourceType.indexPattern,
        fields: [],
        isTsdb: false,
      }),
    });

    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({ index: 'metrics-a', project_routing: '_alias:_origin' })
    );
  });
});
