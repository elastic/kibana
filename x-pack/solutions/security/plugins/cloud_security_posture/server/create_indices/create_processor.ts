/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IngestPutPipelineRequest } from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';

/**
 * Creates or updates an ingest pipeline owned by this plugin.
 *
 * The pipeline is always written so that changes shipped with a new Kibana
 * version (for example a new processor) reach deployments where the pipeline
 * already exists. The request is idempotent.
 */
export const upsertPipeline = async (
  esClient: ElasticsearchClient,
  pipelineConf: IngestPutPipelineRequest,
  logger: Logger
) => {
  const pipelineId = pipelineConf.id;
  try {
    await esClient.ingest.putPipeline(pipelineConf);
    logger.trace(`pipeline: ${pipelineId} was created or updated`);
    return true;
  } catch (error) {
    logger.error(`Failed to create or update CSP pipeline ${pipelineId}. error: ${error.message}`);
    return false;
  }
};
