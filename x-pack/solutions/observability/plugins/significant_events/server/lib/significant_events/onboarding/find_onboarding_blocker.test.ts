/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { TransportResult } from '@elastic/elasticsearch';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { getEsqlColumnSchema } from '@kbn/ai-tools';
import { findOnboardingBlocker } from './find_onboarding_blocker';

jest.mock('@kbn/ai-tools', () => ({
  ...jest.requireActual('@kbn/ai-tools'),
  getEsqlColumnSchema: jest.fn(),
}));

const start = Date.parse('2026-01-01T00:00:00Z');
const end = Date.parse('2026-01-02T00:00:00Z');

const find = (query: jest.Mock) => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  esClient.esql.query.mockImplementation(query);
  return {
    esClient,
    blocker: findOnboardingBlocker({
      index: 'view-a',
      start,
      end,
      esClient,
      logger: loggingSystemMock.createLogger(),
    }),
  };
};

describe('findOnboardingBlocker', () => {
  beforeEach(() => {
    jest.mocked(getEsqlColumnSchema).mockResolvedValue([{ name: '@timestamp', type: 'date' }]);
  });

  it('blocks a source with no document in the sampling window', async () => {
    const { esClient, blocker } = find(jest.fn().mockResolvedValue({ values: [[0]] }));

    await expect(blocker).resolves.toMatchObject({ code: 'no_documents' });
    expect(esClient.esql.query).toHaveBeenCalledWith(
      {
        query:
          'FROM view-a | WHERE @timestamp >= "2026-01-01T00:00:00.000Z" AND @timestamp <= "2026-01-02T00:00:00.000Z" | LIMIT 1 | STATS total = COUNT(*)',
        allow_partial_results: false,
      },
      expect.anything()
    );
  });

  it('blocks a source whose index does not exist yet', async () => {
    const indexNotFound = new errors.ResponseError({
      statusCode: 400,
      headers: {},
      warnings: [],
      meta: {} as unknown as TransportResult['meta'],
      body: {
        error: {
          type: 'verification_exception',
          reason: 'Unknown index [logs-a]',
          root_cause: [{ type: 'verification_exception', reason: 'Unknown index [logs-a]' }],
        },
      },
    } as TransportResult);
    jest.mocked(getEsqlColumnSchema).mockRejectedValue(indexNotFound);
    const { blocker } = find(jest.fn().mockRejectedValue(indexNotFound));

    await expect(blocker).resolves.toMatchObject({ code: 'no_documents' });
  });

  it('blocks nothing on a count it cannot read', async () => {
    const { blocker } = find(jest.fn().mockResolvedValue({ values: [] }));

    await expect(blocker).resolves.toBeUndefined();
  });
});
