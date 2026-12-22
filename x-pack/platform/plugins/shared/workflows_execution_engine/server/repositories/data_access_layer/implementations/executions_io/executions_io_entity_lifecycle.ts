/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, CoreStart, ElasticsearchClient } from '@kbn/core/server';
import { WORKFLOWS_EXECUTIONS_IO_DATA_STREAM } from './constants';
import { ExecutionsIoDataClient } from './executions_io_data_client';
import type { ExecutionsIoClient, StepExecutionIoStore } from './executions_io_data_client';
import { registerExecutionsIoDataStream } from './executions_io_data_stream';
import type { EsExecutionIo } from './types';
import { createRetryingEsClient } from '../../../../lib/create_retrying_es_client';
import type { CreateDataClientDeps, EntityLifecycle } from '../../types';
import { DataStreamDataClient } from '../data_stream/data_stream_data_client';
import { DataStreamMetadataManager } from '../data_stream/data_stream_metadata_manager';
import { DocumentVersionManager } from '../data_stream/document_version_manager';

/**
 * Registers and starts the IO data stream. Step input and output that are not in
 * the stream are read from the step client inside {@link ExecutionsIoDataClient}.
 * This lifecycle creates the single {@link ExecutionsIoDataClient} instance.
 */
export class ExecutionsIoEntityLifecycle implements EntityLifecycle<ExecutionsIoClient> {
  private esClient!: ElasticsearchClient;
  private metadataManager: DataStreamMetadataManager | undefined;

  constructor(
    private readonly deps: CreateDataClientDeps & {
      stepExecutionsDataClient: () => StepExecutionIoStore;
    }
  ) {}

  async initSetup(coreSetup: CoreSetup): Promise<void> {
    registerExecutionsIoDataStream(coreSetup, this.deps.dataRetention);
  }

  async initStart(coreStart: CoreStart): Promise<void> {
    await coreStart.dataStreams.initializeClient(WORKFLOWS_EXECUTIONS_IO_DATA_STREAM);

    this.esClient = createRetryingEsClient(
      coreStart.elasticsearch.client.asInternalUser,
      this.deps.logger
    );
    this.metadataManager = new DataStreamMetadataManager({
      esClient: this.esClient,
      dataStreamName: WORKFLOWS_EXECUTIONS_IO_DATA_STREAM,
      logger: this.deps.logger,
    });
    await this.metadataManager.init();
  }

  async stop(): Promise<void> {
    this.metadataManager?.dispose();
  }

  createClient(): ExecutionsIoClient {
    if (!this.esClient || !this.metadataManager) {
      throw new Error(
        'ExecutionsIoEntityLifecycle.initStart() must complete before creating clients'
      );
    }

    const streamClient = new DataStreamDataClient<EsExecutionIo>({
      esClient: this.esClient,
      dataStreamName: WORKFLOWS_EXECUTIONS_IO_DATA_STREAM,
      versionManager: new DocumentVersionManager({
        esClient: this.esClient,
        dataStreamName: WORKFLOWS_EXECUTIONS_IO_DATA_STREAM,
        metadataManager: this.metadataManager,
      }),
      metadataManager: this.metadataManager,
      logger: this.deps.logger,
      dateField: '@timestamp',
      stampExecutionIoIds: false,
    });

    return new ExecutionsIoDataClient({
      streamClient,
      stepExecutionsDataClient: this.deps.stepExecutionsDataClient(),
    });
  }
}
