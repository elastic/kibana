/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { CASE_INDEX_NAME } from '../constants';
import { CASE_INDEX_MAPPING } from '../mappings/case';
import { ensureCaseIndex } from './case';

const buildDeps = () => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  esClient.indices.putMapping.mockResponse({ acknowledged: true });
  esClient.indices.getMapping.mockResponse({});
  return { esClient, logger: loggerMock.create() };
};

describe('ensureCaseIndex', () => {
  it('creates the index as a lookup index when it does not exist', async () => {
    const { esClient, logger } = buildDeps();
    esClient.indices.exists.mockResponse(false);

    await ensureCaseIndex({ esClient, logger });

    expect(esClient.indices.create).toHaveBeenCalledWith({
      index: CASE_INDEX_NAME,
      mappings: CASE_INDEX_MAPPING,
      settings: {
        'index.hidden': true,
        'index.mode': 'lookup',
        'index.auto_expand_replicas': '0-1',
      },
    });
    expect(esClient.indices.getMapping).not.toHaveBeenCalled();
  });

  it('syncs properties and dynamic templates when the index already exists', async () => {
    const { esClient, logger } = buildDeps();
    esClient.indices.exists.mockResponse(true);

    await ensureCaseIndex({ esClient, logger });

    expect(esClient.indices.putMapping).toHaveBeenCalledTimes(1);
    expect(esClient.indices.putMapping).toHaveBeenCalledWith({
      index: CASE_INDEX_NAME,
      properties: CASE_INDEX_MAPPING.properties,
      dynamic_templates: CASE_INDEX_MAPPING.dynamic_templates,
    });
  });

  it.each(['existing index', 'concurrent create'])(
    'installs the template before finding and updating only unsafe materialized keywords: %s',
    async (scenario) => {
      const { esClient, logger } = buildDeps();
      esClient.indices.exists.mockResponse(scenario === 'existing index');
      esClient.indices.create.mockRejectedValue({
        meta: { body: { error: { type: 'resource_already_exists_exception' } } },
      });
      esClient.indices.getMapping.mockResponse({
        [CASE_INDEX_NAME]: {
          mappings: {
            properties: {
              case: {
                properties: {
                  observables: {
                    properties: {
                      legacy: { type: 'keyword', ignore_above: 32766 },
                      unbounded: { type: 'keyword', index: false },
                      migrated: { type: 'keyword', ignore_above: 8191 },
                      stricter: { type: 'keyword', ignore_above: 256 },
                      other: { type: 'long' },
                    },
                  },
                },
              },
            },
          },
        },
      });

      await ensureCaseIndex({ esClient, logger });

      expect(esClient.indices.putMapping).toHaveBeenNthCalledWith(1, {
        index: CASE_INDEX_NAME,
        properties: CASE_INDEX_MAPPING.properties,
        dynamic_templates: [
          {
            observables_keyword: {
              path_match: 'case.observables.*',
              mapping: { type: 'keyword', ignore_above: 8191 },
            },
          },
        ],
      });
      expect(esClient.indices.putMapping.mock.invocationCallOrder[0]).toBeLessThan(
        esClient.indices.getMapping.mock.invocationCallOrder[0]
      );
      expect(esClient.indices.putMapping).toHaveBeenNthCalledWith(2, {
        index: CASE_INDEX_NAME,
        properties: {
          'case.observables.legacy': { type: 'keyword', ignore_above: 8191 },
          'case.observables.unbounded': { type: 'keyword', index: false, ignore_above: 8191 },
        },
      });
    }
  );

  it('does not continue the migration if the new template has not been acknowledged', async () => {
    const { esClient, logger } = buildDeps();
    esClient.indices.exists.mockResponse(true);
    esClient.indices.putMapping.mockResponse({ acknowledged: false });

    await expect(ensureCaseIndex({ esClient, logger })).rejects.toThrow('not acknowledged');
    expect(esClient.indices.getMapping).not.toHaveBeenCalled();
  });
});
