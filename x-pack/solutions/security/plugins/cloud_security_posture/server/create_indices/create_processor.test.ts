/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { upsertPipeline } from './create_processor';
import { scorePipelineIngestConfig } from './ingest_pipelines';

const mockEsClient = elasticsearchClientMock.createClusterClient().asScoped().asInternalUser;

describe('upsertPipeline', () => {
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;

  beforeEach(() => {
    logger = loggingSystemMock.createLogger();
    jest.resetAllMocks();
  });

  it('writes the pipeline without checking whether it already exists', async () => {
    const result = await upsertPipeline(mockEsClient, scorePipelineIngestConfig, logger);

    expect(result).toBe(true);
    expect(mockEsClient.ingest.getPipeline).not.toHaveBeenCalled();
    expect(mockEsClient.ingest.putPipeline).toHaveBeenCalledTimes(1);
    expect(mockEsClient.ingest.putPipeline).toHaveBeenCalledWith(scorePipelineIngestConfig);
  });

  it('returns false and logs when the pipeline cannot be written', async () => {
    mockEsClient.ingest.putPipeline.mockRejectedValueOnce(new Error('boom'));

    const result = await upsertPipeline(mockEsClient, scorePipelineIngestConfig, logger);

    expect(result).toBe(false);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining(
        `Failed to create or update CSP pipeline ${scorePipelineIngestConfig.id}`
      )
    );
  });
});
