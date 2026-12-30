/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { getRuntimeAndAliasFields } from './get_runtime_and_alias_fields';

// Response of `GET poc311405-types/_mapping?filter_path=*.mappings.runtime,**.path` on
// Elasticsearch 9.7.0-SNAPSHOT for an index with one runtime field and one alias. The filter drops the
// alias `type`; it is kept here only to satisfy the client typings, the code reads `path` alone.
const filteredMappingResponse: estypes.IndicesGetMappingResponse = {
  'poc311405-types': {
    mappings: {
      runtime: {
        'host.hostname_upper': {
          type: 'keyword',
          script: { source: "emit(doc['host.name'].value.toUpperCase())", lang: 'painless' },
        },
      },
      properties: { user: { properties: { account: { type: 'alias', path: 'user.name' } } } },
    },
  },
};

describe('getRuntimeAndAliasFields', () => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('requests only the runtime definitions and alias paths of the rule indices', async () => {
    esClient.indices.getMapping.mockResponse(filteredMappingResponse);

    const result = await getRuntimeAndAliasFields({ esClient, index: ['poc311405-types'] });

    expect(esClient.indices.getMapping).toHaveBeenCalledWith({
      index: ['poc311405-types'],
      filter_path: ['*.mappings.runtime', '**.path'],
      ignore_unavailable: true,
      allow_no_indices: true,
    });
    expect(result).toEqual({
      runtimeFields: ['host.hostname_upper'],
      aliasFields: ['user.account'],
    });
  });

  it('merges and sorts the names of several indices, expanding composite runtime fields', async () => {
    esClient.indices.getMapping.mockResponse({
      ...filteredMappingResponse,
      'logs-2': {
        mappings: {
          runtime: {
            'host.hostname_upper': { type: 'keyword' },
            addr: { type: 'composite', fields: { ip: { type: 'ip' }, port: { type: 'long' } } },
          },
          properties: {
            source: { properties: { address: { type: 'alias', path: 'source.ip' } } },
            user: { properties: { account: { type: 'alias', path: 'user.name' } } },
          },
        },
      },
      'logs-3': { mappings: {} },
    });

    const result = await getRuntimeAndAliasFields({
      esClient,
      index: ['poc311405-types', 'logs-*'],
    });

    expect(result).toEqual({
      runtimeFields: ['addr.ip', 'addr.port', 'host.hostname_upper'],
      aliasFields: ['source.address', 'user.account'],
    });
  });

  it('returns empty lists without a warning when the indices have no runtime or alias fields', async () => {
    esClient.indices.getMapping.mockResponse({});

    expect(await getRuntimeAndAliasFields({ esClient, index: ['logs-*'] })).toEqual({
      runtimeFields: [],
      aliasFields: [],
    });
  });

  it('returns empty lists and a warning when the mapping cannot be read', async () => {
    esClient.indices.getMapping.mockRejectedValue(new Error('security_exception: forbidden'));

    expect(
      await getRuntimeAndAliasFields({ esClient, index: ['logs-*', 'remote:logs-*'] })
    ).toEqual({
      runtimeFields: [],
      aliasFields: [],
      warning:
        'Failed to read the runtime and alias fields of logs-*, remote:logs-*: security_exception: forbidden. Alerts may be missing the values of runtime and alias fields.',
    });
  });
});
