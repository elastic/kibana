/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { errors as EsErrors } from '@elastic/elasticsearch';
import type { DiagnosticResult } from '@elastic/elasticsearch';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import type { Logger } from '@kbn/logging';
import { mappings, type MappingsDefinition } from '@kbn/es-mappings';
import { initializeDataStream } from './data_stream';
import type { DataStreamDefinition } from '../types';

describe('initializeDataStream', () => {
  let logger: Logger;
  let elasticsearchClient: jest.Mocked<ElasticsearchClient>;

  const testMappings = {
    properties: {
      '@timestamp': mappings.date(),
      mappedField: mappings.keyword(),
    },
  } satisfies MappingsDefinition;
  const testDataStream: DataStreamDefinition<typeof testMappings> = {
    name: 'test-data-stream',
    version: 2,
    template: { mappings: testMappings },
  };
  const existingDataStream = {
    name: testDataStream.name,
    indices: [{ index_name: '.ds-test-data-stream-000001', index_uuid: 'test-uuid' }],
  } as unknown as Parameters<typeof initializeDataStream>[0]['existingDataStream'];
  const existingIndexTemplate = {
    index_template: { _meta: { version: 1 }, template: {} },
  } as unknown as Parameters<typeof initializeDataStream>[0]['existingIndexTemplate'];

  beforeEach(() => {
    logger = loggingSystemMock.createLogger();
    elasticsearchClient = elasticsearchClientMock.createInternalClient();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('does not update lifecycle when only key ordering differs', async () => {
    const newLifecycle = {
      enabled: true,
      data_retention: '30d',
    } as const;
    const existingLifecycle = {
      data_retention: '30d',
      enabled: true,
    } as const;
    const dataStream: DataStreamDefinition<typeof testMappings> = {
      name: 'test-data-stream',
      version: 2,
      template: {
        mappings: testMappings,
        lifecycle: newLifecycle,
      },
    };

    (elasticsearchClient.indices.simulateIndexTemplate as jest.Mock).mockResolvedValue({
      template: {
        mappings: dataStream.template.mappings,
      },
    });

    (elasticsearchClient.indices.putMapping as jest.Mock).mockResolvedValue({
      acknowledged: true,
    });

    await initializeDataStream({
      logger,
      elasticsearchClient,
      dataStream,
      existingDataStream: {
        name: dataStream.name,
        indices: [
          {
            index_name: '.ds-test-data-stream-000001',
            index_uuid: 'test-uuid',
          },
        ],
      } as any,
      existingIndexTemplate: {
        index_template: {
          _meta: {
            version: 1,
          },
          template: {
            lifecycle: existingLifecycle,
          },
        },
      } as any,
      skipCreation: false,
    });

    expect(elasticsearchClient.indices.putMapping).toHaveBeenCalledTimes(1);
    expect(elasticsearchClient.indices.putDataLifecycle).not.toHaveBeenCalled();
    expect(elasticsearchClient.indices.deleteDataLifecycle).not.toHaveBeenCalled();
  });

  it('retries template simulation when the response has no mappings', async () => {
    jest.useFakeTimers();
    (elasticsearchClient.indices.simulateIndexTemplate as jest.Mock)
      .mockResolvedValueOnce({})
      .mockResolvedValue({
        template: { mappings: testMappings },
      });

    try {
      const initialization = initializeDataStream({
        logger,
        elasticsearchClient,
        dataStream: testDataStream,
        existingDataStream,
        existingIndexTemplate,
        skipCreation: false,
      });
      const assertion = expect(initialization).resolves.toEqual({ uptoDate: true });
      await jest.advanceTimersByTimeAsync(20_000);

      await assertion;
      expect(elasticsearchClient.indices.simulateIndexTemplate).toHaveBeenCalledTimes(2);
      expect(elasticsearchClient.indices.putMapping).toHaveBeenCalledWith({
        index: '.ds-test-data-stream-000001',
        ...testMappings,
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('retries missing mappings after transient 429 responses', async () => {
    jest.useFakeTimers();
    // p-retry stretches each delay by up to 2x. Without this the four waits (15s) can pass 20s.
    const random = jest.spyOn(Math, 'random').mockReturnValue(0);
    const tooManyRequestsResponse: DiagnosticResult = {
      statusCode: 429,
      body: {
        error: {
          type: 'too_many_requests_exception',
          reason: 'too many requests',
          root_cause: [],
        },
      },
      warnings: [],
      headers: {},
      meta: {
        context: null,
        name: 'Elasticsearch',
        request: {
          params: {
            method: 'GET',
            path: '/_index_template/test-data-stream',
          },
          options: {},
          id: 'test',
        },
        connection: null,
        attempts: 1,
        aborted: false,
      },
    };
    const tooManyRequestsError = new EsErrors.ResponseError(tooManyRequestsResponse);
    (elasticsearchClient.indices.simulateIndexTemplate as jest.Mock)
      .mockRejectedValueOnce(tooManyRequestsError)
      .mockRejectedValueOnce(tooManyRequestsError)
      .mockRejectedValueOnce(tooManyRequestsError)
      .mockResolvedValueOnce({})
      .mockResolvedValue({
        template: { mappings: testMappings },
      });

    try {
      const initialization = initializeDataStream({
        logger,
        elasticsearchClient,
        dataStream: testDataStream,
        existingDataStream,
        existingIndexTemplate,
        skipCreation: false,
      });
      const assertion = expect(initialization).resolves.toEqual({ uptoDate: true });
      await jest.advanceTimersByTimeAsync(1_000);
      await jest.advanceTimersByTimeAsync(2_000);
      await jest.advanceTimersByTimeAsync(4_000);
      await jest.advanceTimersByTimeAsync(8_000);

      await assertion;
      expect(elasticsearchClient.indices.simulateIndexTemplate).toHaveBeenCalledTimes(5);
      expect(elasticsearchClient.indices.putMapping).toHaveBeenCalledWith({
        index: '.ds-test-data-stream-000001',
        ...testMappings,
      });
    } finally {
      random.mockRestore();
      jest.useRealTimers();
    }
  });

  it('fails after the retry budget when template simulation has no mappings', async () => {
    jest.useFakeTimers();
    (elasticsearchClient.indices.simulateIndexTemplate as jest.Mock).mockResolvedValue({});

    try {
      const initialization = initializeDataStream({
        logger,
        elasticsearchClient,
        dataStream: testDataStream,
        existingDataStream,
        existingIndexTemplate,
        skipCreation: false,
      });
      const assertion = expect(initialization).rejects.toEqual(
        new Error('Template simulation for data stream [test-data-stream] did not include mappings')
      );
      await jest.advanceTimersByTimeAsync(20_000);

      await assertion;
      expect(elasticsearchClient.indices.simulateIndexTemplate).toHaveBeenCalledTimes(4);
      expect(elasticsearchClient.indices.putMapping).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });
});
