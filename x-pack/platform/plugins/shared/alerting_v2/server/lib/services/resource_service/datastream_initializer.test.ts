/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DiagnosticResult } from '@elastic/elasticsearch';
import { errors } from '@elastic/elasticsearch';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-internal/mocks';

import type { ResourceDefinition } from '../../../resources/datastreams/types';
import { EsUnacknowledgedError } from '../retry_service/es_unacknowledged_error';
import { DatastreamInitializer } from './datastream_initializer';
import type { DeeplyMockedApi } from '@kbn/core-elasticsearch-client-server/mocks';
import { loggerMock } from '@kbn/logging-mocks';

describe('DatastreamInitializer', () => {
  let esClient: DeeplyMockedApi<ElasticsearchClient>;
  let mockLogger: jest.Mocked<Logger>;

  const resourceDefinition: ResourceDefinition = {
    key: 'data_stream:.alerting-test',
    dataStreamName: '.alerting-test',
    version: 1,
    mappings: {
      dynamic: false,
      properties: {
        '@timestamp': { type: 'date' },
      },
    },
    lifecycle: {},
    finalPipeline: {
      id: '.alerting-test-ingest-timestamp',
      version: 2,
      processors: [{ set: { field: '@timestamp', value: '{{{_ingest.timestamp}}}' } }],
    },
  };

  const pipelineNotFound = () =>
    new errors.ResponseError({ statusCode: 404, body: {} } as DiagnosticResult);

  beforeEach(() => {
    jest.clearAllMocks();
    mockLogger = loggerMock.create();
    // data streams uses the esClient internally
    esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.indices.getDataStream.mockResolvedValue({ data_streams: [] });
    esClient.indices.getIndexTemplate.mockResolvedValue({ index_templates: [] });
    esClient.indices.putIndexTemplate.mockResolvedValue({ acknowledged: true });
    esClient.indices.createDataStream.mockResolvedValue({ acknowledged: true });
    esClient.indices.putSettings.mockResolvedValue({ acknowledged: true });
    esClient.ingest.getPipeline.mockRejectedValue(pipelineNotFound());
    esClient.ingest.putPipeline.mockResolvedValue({ acknowledged: true });
    esClient.indices.putDataLifecycle.mockResolvedValue({ acknowledged: true });
  });

  describe('data stream lifecycle', () => {
    const managedDefinition: ResourceDefinition = { ...resourceDefinition, manageLifecycle: true };

    it('does not touch the lifecycle of a data stream that does not manage it', async () => {
      const initializer = new DatastreamInitializer(mockLogger, esClient, resourceDefinition);

      await initializer.initialize();

      expect(esClient.indices.putDataLifecycle).not.toHaveBeenCalled();
    });

    it('applies the retention to the data stream', async () => {
      const initializer = new DatastreamInitializer(mockLogger, esClient, {
        ...managedDefinition,
        lifecycle: { data_retention: '90d' },
      });

      await initializer.initialize();

      expect(esClient.indices.putDataLifecycle).toHaveBeenCalledWith({
        name: resourceDefinition.dataStreamName,
        enabled: true,
        data_retention: '90d',
      });
    });

    it('applies a lifecycle without retention, removing a previously applied one', async () => {
      const initializer = new DatastreamInitializer(mockLogger, esClient, managedDefinition);

      await initializer.initialize();

      expect(esClient.indices.putDataLifecycle).toHaveBeenCalledWith({
        name: resourceDefinition.dataStreamName,
        enabled: true,
      });
    });

    it('applies the lifecycle when the data stream already exists', async () => {
      esClient.indices.createDataStream.mockRejectedValueOnce(
        new errors.ResponseError({ statusCode: 409 } as DiagnosticResult)
      );

      const initializer = new DatastreamInitializer(mockLogger, esClient, {
        ...managedDefinition,
        lifecycle: { data_retention: '30d' },
      });
      await initializer.initialize();

      expect(esClient.indices.putDataLifecycle).toHaveBeenCalledWith({
        name: resourceDefinition.dataStreamName,
        enabled: true,
        data_retention: '30d',
      });
    });

    it('fails initialization when applying the lifecycle fails, so a previous retention is not kept', async () => {
      esClient.indices.putDataLifecycle.mockRejectedValue(
        new errors.ResponseError({ statusCode: 500 } as DiagnosticResult)
      );

      const initializer = new DatastreamInitializer(mockLogger, esClient, managedDefinition);

      await expect(initializer.initialize()).rejects.toMatchObject({ statusCode: 500 });
    });

    it('fails initialization with a retryable error when applying the lifecycle is not acknowledged', async () => {
      esClient.indices.putDataLifecycle.mockResolvedValue({ acknowledged: false });

      const initializer = new DatastreamInitializer(mockLogger, esClient, managedDefinition);

      await expect(initializer.initialize()).rejects.toBeInstanceOf(EsUnacknowledgedError);
    });
  });

  describe('version skew', () => {
    const managedDefinition: ResourceDefinition = {
      ...resourceDefinition,
      version: 2,
      manageLifecycle: true,
      lifecycle: { data_retention: '30d' },
    };

    const mockDeployedTemplateVersion = (version: number) => {
      esClient.indices.getIndexTemplate.mockResolvedValue({
        index_templates: [
          {
            name: resourceDefinition.dataStreamName,
            index_template: {
              index_patterns: [],
              composed_of: [],
              _meta: { version, previousVersions: [] },
            },
          },
        ],
      });
    };

    it('does not change the lifecycle or the index settings when a newer version installed the template', async () => {
      mockDeployedTemplateVersion(3);

      const initializer = new DatastreamInitializer(mockLogger, esClient, managedDefinition);
      await initializer.initialize();

      expect(esClient.indices.putDataLifecycle).not.toHaveBeenCalled();
      expect(esClient.indices.putSettings).not.toHaveBeenCalled();
    });

    it('applies the lifecycle and the index settings when the template is on the same version', async () => {
      mockDeployedTemplateVersion(2);

      const initializer = new DatastreamInitializer(mockLogger, esClient, managedDefinition);
      await initializer.initialize();

      expect(esClient.indices.putDataLifecycle).toHaveBeenCalledWith({
        name: resourceDefinition.dataStreamName,
        enabled: true,
        data_retention: '30d',
      });
      expect(esClient.indices.putSettings).toHaveBeenCalledTimes(2);
    });

    it('upgrades the lifecycle and the index settings when an older version installed the template', async () => {
      mockDeployedTemplateVersion(1);

      const initializer = new DatastreamInitializer(mockLogger, esClient, managedDefinition);
      await initializer.initialize();

      expect(esClient.indices.putDataLifecycle).toHaveBeenCalledWith({
        name: resourceDefinition.dataStreamName,
        enabled: true,
        data_retention: '30d',
      });
      expect(esClient.indices.putSettings).toHaveBeenCalledTimes(2);
    });

    it('fails initialization when reading the deployed template fails', async () => {
      esClient.indices.createDataStream.mockImplementation(async () => {
        esClient.indices.getIndexTemplate.mockRejectedValue(
          new errors.ResponseError({ statusCode: 500 } as DiagnosticResult)
        );
        return { acknowledged: true };
      });

      const initializer = new DatastreamInitializer(mockLogger, esClient, managedDefinition);
      await expect(initializer.initialize()).rejects.toMatchObject({ statusCode: 500 });
      expect(esClient.indices.putDataLifecycle).not.toHaveBeenCalled();
    });
  });

  describe('ingest pipeline', () => {
    it('installs the pipeline before the index template', async () => {
      const initializer = new DatastreamInitializer(mockLogger, esClient, resourceDefinition);

      await initializer.initialize();

      expect(esClient.ingest.putPipeline).toHaveBeenCalledWith({
        id: resourceDefinition.finalPipeline.id,
        version: resourceDefinition.finalPipeline.version,
        processors: resourceDefinition.finalPipeline.processors,
        _meta: { managed: true },
      });
      expect(esClient.ingest.putPipeline.mock.invocationCallOrder[0]).toBeLessThan(
        esClient.indices.putIndexTemplate.mock.invocationCallOrder[0]
      );
    });

    it('wires the pipeline as index.final_pipeline on the index template', async () => {
      const initializer = new DatastreamInitializer(mockLogger, esClient, resourceDefinition);

      await initializer.initialize();

      expect(esClient.indices.putIndexTemplate).toHaveBeenCalledWith(
        expect.objectContaining({
          template: expect.objectContaining({
            settings: expect.objectContaining({
              'index.final_pipeline': resourceDefinition.finalPipeline.id,
            }),
          }),
        })
      );
    });

    it('skips the pipeline install when the deployed version is current', async () => {
      esClient.ingest.getPipeline.mockResolvedValue({
        [resourceDefinition.finalPipeline.id]: { version: 2, processors: [] },
      });

      const initializer = new DatastreamInitializer(mockLogger, esClient, resourceDefinition);
      await initializer.initialize();

      expect(esClient.ingest.putPipeline).not.toHaveBeenCalled();
    });

    it('upgrades the pipeline when the deployed version is older', async () => {
      esClient.ingest.getPipeline.mockResolvedValue({
        [resourceDefinition.finalPipeline.id]: { version: 1, processors: [] },
      });

      const initializer = new DatastreamInitializer(mockLogger, esClient, resourceDefinition);
      await initializer.initialize();

      expect(esClient.ingest.putPipeline).toHaveBeenCalledTimes(1);
    });

    it('fails initialization with a retryable error when the pipeline install is not acknowledged', async () => {
      esClient.ingest.putPipeline.mockResolvedValue({ acknowledged: false });

      const initializer = new DatastreamInitializer(mockLogger, esClient, resourceDefinition);
      await expect(initializer.initialize()).rejects.toBeInstanceOf(EsUnacknowledgedError);
      expect(esClient.indices.putIndexTemplate).not.toHaveBeenCalled();
    });

    it('re-throws non-404 errors when reading the deployed pipeline', async () => {
      esClient.ingest.getPipeline.mockRejectedValue(
        new errors.ResponseError({ statusCode: 500 } as DiagnosticResult)
      );

      const initializer = new DatastreamInitializer(mockLogger, esClient, resourceDefinition);
      await expect(initializer.initialize()).rejects.toThrow();
      expect(esClient.indices.putIndexTemplate).not.toHaveBeenCalled();
    });

    it('applies index.final_pipeline to existing backing indices', async () => {
      const initializer = new DatastreamInitializer(mockLogger, esClient, resourceDefinition);

      await initializer.initialize();

      expect(esClient.indices.putSettings).toHaveBeenCalledWith({
        index: resourceDefinition.dataStreamName,
        settings: { 'index.final_pipeline': resourceDefinition.finalPipeline.id },
      });
    });

    it('fails initialization when applying index.final_pipeline to existing indices fails', async () => {
      esClient.indices.putSettings.mockImplementation(async ({ settings }) => {
        if (settings && 'index.final_pipeline' in settings) {
          throw new errors.ResponseError({ statusCode: 500 } as DiagnosticResult);
        }
        return { acknowledged: true };
      });

      const initializer = new DatastreamInitializer(mockLogger, esClient, resourceDefinition);
      await expect(initializer.initialize()).rejects.toThrow();
    });

    it('fails initialization with a retryable error when applying index.final_pipeline to existing indices is not acknowledged', async () => {
      esClient.indices.putSettings.mockImplementation(async ({ settings }) => ({
        acknowledged: !(settings && 'index.final_pipeline' in settings),
      }));

      const initializer = new DatastreamInitializer(mockLogger, esClient, resourceDefinition);
      await expect(initializer.initialize()).rejects.toBeInstanceOf(EsUnacknowledgedError);
    });
  });

  it('installs the index template with DSL lifecycle, then creates the data stream', async () => {
    const initializer = new DatastreamInitializer(mockLogger, esClient, resourceDefinition);

    await initializer.initialize();

    expect(esClient.indices.putIndexTemplate).toHaveBeenCalledWith(
      expect.objectContaining({
        name: resourceDefinition.dataStreamName,
        template: expect.objectContaining({
          lifecycle: resourceDefinition.lifecycle,
        }),
      })
    );

    expect(esClient.indices.createDataStream).toHaveBeenCalledWith({
      name: resourceDefinition.dataStreamName,
    });
  });

  it('installs the expected index template settings', async () => {
    const initializer = new DatastreamInitializer(mockLogger, esClient, resourceDefinition);

    await initializer.initialize();

    expect(esClient.indices.putIndexTemplate).toHaveBeenCalledWith(
      expect.objectContaining({
        template: expect.objectContaining({
          settings: expect.objectContaining({
            'index.auto_expand_replicas': '0-1',
            'index.mapping.total_fields.limit': 2500,
            'index.mapping.total_fields.ignore_dynamic_beyond_limit': true,
            'index.lifecycle.prefer_ilm': false,
          }),
        }),
      })
    );
  });

  it('ignores 409 errors when creating the data stream', async () => {
    esClient.indices.createDataStream.mockRejectedValueOnce(
      new errors.ResponseError({ statusCode: 409 } as DiagnosticResult)
    );

    const initializer = new DatastreamInitializer(mockLogger, esClient, resourceDefinition);
    await expect(initializer.initialize()).resolves.toBeUndefined();
  });

  it('ignores 400 errors of type resource_already_exists_exception when creating the data stream', async () => {
    esClient.indices.createDataStream.mockRejectedValueOnce(
      new errors.ResponseError({
        statusCode: 400,
        body: { error: { type: 'resource_already_exists_exception' } },
      } as DiagnosticResult)
    );

    const initializer = new DatastreamInitializer(mockLogger, esClient, resourceDefinition);
    await expect(initializer.initialize()).resolves.toBeUndefined();
  });

  it('re-throws 400 errors other than resource_already_exists_exception when creating the data stream', async () => {
    esClient.indices.createDataStream.mockRejectedValueOnce(
      new errors.ResponseError({
        statusCode: 400,
      } as DiagnosticResult)
    );

    const initializer = new DatastreamInitializer(mockLogger, esClient, resourceDefinition);
    await expect(initializer.initialize()).rejects.toThrow();
  });

  it('re-throws the rest of the errors when creating the data stream', async () => {
    esClient.indices.createDataStream.mockRejectedValueOnce(
      new errors.ResponseError({
        statusCode: 500,
      } as DiagnosticResult)
    );

    const initializer = new DatastreamInitializer(mockLogger, esClient, resourceDefinition);
    await expect(initializer.initialize()).rejects.toThrow();
  });

  it('applies auto_expand_replicas to existing backing indices', async () => {
    const initializer = new DatastreamInitializer(mockLogger, esClient, resourceDefinition);

    await initializer.initialize();

    expect(esClient.indices.putSettings).toHaveBeenCalledWith({
      index: resourceDefinition.dataStreamName,
      settings: { 'index.auto_expand_replicas': '0-1' },
    });
  });

  it('applies auto_expand_replicas to existing backing indices when the data stream already exists', async () => {
    esClient.indices.createDataStream.mockRejectedValueOnce(
      new errors.ResponseError({ statusCode: 409 } as DiagnosticResult)
    );

    const initializer = new DatastreamInitializer(mockLogger, esClient, resourceDefinition);
    await initializer.initialize();

    expect(esClient.indices.putSettings).toHaveBeenCalledWith({
      index: resourceDefinition.dataStreamName,
      settings: { 'index.auto_expand_replicas': '0-1' },
    });
  });

  it('does not fail initialization when updating existing backing indices replica settings fails', async () => {
    esClient.indices.putSettings.mockImplementation(async ({ settings }) => {
      if (settings && 'index.auto_expand_replicas' in settings) {
        throw new errors.ResponseError({ statusCode: 500 } as DiagnosticResult);
      }
      return { acknowledged: true };
    });

    const initializer = new DatastreamInitializer(mockLogger, esClient, resourceDefinition);

    await expect(initializer.initialize()).resolves.toBeUndefined();
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Failed to update auto_expand_replicas')
    );
  });

  it('installs the index template with the max priority so it wins over overlapping user templates', async () => {
    const initializer = new DatastreamInitializer(mockLogger, esClient, resourceDefinition);

    await initializer.initialize();

    expect(esClient.indices.putIndexTemplate).toHaveBeenCalledWith(
      expect.objectContaining({
        // Max Java long value, serialized as a string to avoid JS number precision loss.
        priority: '9223372036854775807',
      })
    );
  });

  it('never deletes or recreates existing data or indices', async () => {
    esClient.indices.createDataStream.mockRejectedValueOnce(
      new errors.ResponseError({ statusCode: 409 } as DiagnosticResult)
    );

    const initializer = new DatastreamInitializer(mockLogger, esClient, {
      ...resourceDefinition,
      manageLifecycle: true,
    });
    await initializer.initialize();

    expect(esClient.indices.deleteDataStream).not.toHaveBeenCalled();
    expect(esClient.indices.delete).not.toHaveBeenCalled();
    expect(esClient.deleteByQuery).not.toHaveBeenCalled();
  });
});
