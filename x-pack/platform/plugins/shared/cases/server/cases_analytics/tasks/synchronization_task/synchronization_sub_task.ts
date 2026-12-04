/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import {
  TaskErrorSource,
  createTaskRunError,
  throwRetryableError,
  throwUnrecoverableError,
} from '@kbn/task-manager-plugin/server';
import type { ElasticsearchClient } from '@kbn/core/server';
import type {
  IndicesGetMappingResponse,
  QueryDslQueryContainer,
} from '@elastic/elasticsearch/lib/api/types';
import { isRetryableEsClientError } from '@kbn/core-elasticsearch-server-utils';
import type { Owner } from '../../../../common/constants/types';
import { type CAISyncType, SYNCHRONIZATION_QUERIES_DICTIONARY } from '../../constants';
import { CAI_CASES_INDEX_SCRIPT_ID } from '../../cases_index/painless_scripts';
import {
  reindexCasesWithObservables,
  type CaseReindexCursor,
} from '../../cases_index/reindex_with_observables';
import { repairObservablePreviews } from '../../cases_index/repair_observable_previews';

const LOOKBACK_WINDOW = 5 * 60 * 1000;

interface SynchronizationTaskState {
  lastSyncSuccess?: Date | undefined;
  lastSyncAttempt?: Date | undefined;
  esReindexTaskId?: TaskId | undefined;
  syncType?: CAISyncType;
  observablePreviewAfter?: string;
  caseReindex?: CaseReindexCursor;
}

enum ReindexStatus {
  RUNNING = 'running',
  COMPLETED = 'completed',
  FAILED = 'failed',
  MISSING_TASK_ID = 'missing_task_id',
}

export class SynchronizationSubTaskRunner {
  private readonly sourceIndex: string;
  private readonly destIndex: string;
  private readonly owner: Owner;
  private readonly spaceId: string;
  private readonly syncType: CAISyncType;
  private readonly esClient: ElasticsearchClient;
  private readonly logger: Logger;
  private readonly errorSource = TaskErrorSource.FRAMEWORK;
  private readonly esReindexTaskId: TaskId | undefined;
  private lastSyncSuccess: Date | undefined;
  private lastSyncAttempt: Date | undefined;
  private readonly observablePreviewAfter?: string;
  private readonly caseReindex?: CaseReindexCursor;
  private readonly signal: AbortSignal;

  constructor({
    esReindexTaskId,
    observablePreviewAfter,
    caseReindex,
    signal,
    lastSyncSuccess,
    lastSyncAttempt,
    sourceIndex,
    destIndex,
    owner,
    spaceId,
    syncType,
    esClient,
    logger,
  }: {
    esReindexTaskId?: TaskId;
    observablePreviewAfter?: string;
    caseReindex?: CaseReindexCursor;
    signal: AbortSignal;
    lastSyncSuccess?: string;
    lastSyncAttempt?: string;
    sourceIndex: string;
    destIndex: string;
    owner: Owner;
    spaceId: string;
    syncType: CAISyncType;
    esClient: ElasticsearchClient;
    logger: Logger;
  }) {
    if (lastSyncSuccess) this.lastSyncSuccess = new Date(lastSyncSuccess);
    if (lastSyncAttempt) this.lastSyncAttempt = new Date(lastSyncAttempt);
    this.esReindexTaskId = esReindexTaskId;
    this.observablePreviewAfter = observablePreviewAfter;
    this.caseReindex = caseReindex;
    this.signal = signal;
    this.sourceIndex = sourceIndex;
    this.destIndex = destIndex;
    this.owner = owner;
    this.spaceId = spaceId;
    this.syncType = syncType;
    this.esClient = esClient;
    this.logger = logger;
  }

  public async run(): Promise<SynchronizationTaskState | undefined> {
    const esClient = this.esClient;

    try {
      const destIndexExists = await esClient.indices.exists({ index: this.destIndex });

      if (!destIndexExists) {
        this.logDebug('Destination index does not exist, skipping synchronization task.');
        return;
      }

      const previousReindexStatus = await this.getPreviousReindexStatus(esClient);
      this.logDebug(`Previous synchronization task status: "${previousReindexStatus}".`);
      if (previousReindexStatus === ReindexStatus.RUNNING) {
        return this.getSyncState();
      }

      await this.isIndexAvailable(esClient);
      if (!this.caseReindex) {
        this.updateLastSyncTimes({
          updateSuccessTime: previousReindexStatus === ReindexStatus.COMPLETED,
        });
      }
      return await this.synchronizeIndex({ esClient });
    } catch (e) {
      if (isRetryableEsClientError(e)) {
        throwRetryableError(
          createTaskRunError(new Error(this.handleErrorMessage(e.message)), this.errorSource),
          true
        );
      }

      this.handleErrorMessage(e.message);
      throwUnrecoverableError(createTaskRunError(e, this.errorSource));
    }
  }

  private updateLastSyncTimes({ updateSuccessTime }: { updateSuccessTime?: boolean }) {
    this.logDebug('Updating lastSyncAttempt and lastSyncSuccess before synchronization.');

    if (updateSuccessTime) {
      this.lastSyncSuccess = this.lastSyncAttempt;
    }
    this.lastSyncAttempt = new Date();
  }

  private async synchronizeIndex({
    esClient,
  }: {
    esClient: ElasticsearchClient;
  }): Promise<SynchronizationTaskState> {
    const painlessScript = await this.getPainlessScript(esClient);

    if (painlessScript.found) {
      this.logDebug(`Synchronizing with ${this.sourceIndex}.`);

      if (painlessScript._id === CAI_CASES_INDEX_SCRIPT_ID) {
        const scope = {
          esClient,
          sourceIndex: this.sourceIndex,
          destIndex: this.destIndex,
          signal: this.signal,
        };
        const caseReindex = await reindexCasesWithObservables({
          ...scope,
          sourceQuery: this.buildSourceQuery(),
          scriptId: painlessScript._id,
          cursor: this.caseReindex,
        });
        if (caseReindex) {
          return {
            syncType: this.syncType,
            lastSyncSuccess: this.lastSyncSuccess,
            lastSyncAttempt: this.lastSyncAttempt,
            caseReindex,
            observablePreviewAfter: this.observablePreviewAfter,
          };
        }
        const observablePreviewAfter = await repairObservablePreviews({
          ...scope,
          spaceId: this.spaceId,
          owner: this.owner,
          after: this.observablePreviewAfter,
        });
        // Both writes have finished; there is no asynchronous ES task to poll next time.
        return {
          syncType: this.syncType,
          lastSyncSuccess: this.lastSyncAttempt,
          lastSyncAttempt: this.lastSyncAttempt,
          observablePreviewAfter,
        };
      }

      const reindexResponse = await esClient.reindex({
        source: {
          index: this.sourceIndex,
          query: this.buildSourceQuery(),
        },
        dest: { index: this.destIndex },
        script: {
          id: painlessScript._id,
        },
        /** If `true`, the request refreshes affected shards to make this operation visible to search. */
        refresh: true,
        /** We do not wait for the es reindex operation to be completed. */
        wait_for_completion: false,
      });

      return {
        syncType: this.syncType,
        lastSyncSuccess: this.lastSyncSuccess,
        lastSyncAttempt: this.lastSyncAttempt,
        esReindexTaskId: reindexResponse.task,
      };
    } else {
      throw createTaskRunError(
        new Error(this.handleErrorMessage('Painless script not found.')),
        this.errorSource
      );
    }
  }

  private async getPreviousReindexStatus(esClient: ElasticsearchClient): Promise<ReindexStatus> {
    this.logDebug('Checking previous synchronization task status.');

    if (!this.esReindexTaskId) {
      return ReindexStatus.MISSING_TASK_ID;
    }

    const taskResponse = await esClient.tasks.get({ task_id: this.esReindexTaskId.toString() });

    if (!taskResponse.completed) {
      return ReindexStatus.RUNNING;
    }

    if (taskResponse.response?.failures?.length || taskResponse?.error) {
      return ReindexStatus.FAILED;
    }

    return ReindexStatus.COMPLETED;
  }

  private buildSourceQuery(): QueryDslQueryContainer {
    return SYNCHRONIZATION_QUERIES_DICTIONARY[this.syncType](
      this.lastSyncSuccess ??
        new Date((this.lastSyncAttempt?.getTime() ?? Date.now()) - LOOKBACK_WINDOW),
      this.spaceId,
      this.owner
    );
  }

  private getSyncState(): SynchronizationTaskState {
    return {
      lastSyncSuccess: this.lastSyncSuccess,
      lastSyncAttempt: this.lastSyncAttempt,
      esReindexTaskId: this.esReindexTaskId,
      syncType: this.syncType,
    };
  }

  private async getMapping(esClient: ElasticsearchClient): Promise<IndicesGetMappingResponse> {
    this.logDebug('Getting index mapping.');

    return esClient.indices.getMapping({
      index: this.destIndex,
    });
  }

  private async getPainlessScript(esClient: ElasticsearchClient) {
    const painlessScriptId = await this.getPainlessScriptId(esClient);

    this.logDebug(`Getting painless script with id: "${painlessScriptId}".`);

    return esClient.getScript({
      id: painlessScriptId,
    });
  }

  private async getPainlessScriptId(esClient: ElasticsearchClient): Promise<string> {
    const mapping = await this.getMapping(esClient);
    const painlessScriptId = mapping[this.destIndex].mappings._meta?.painless_script_id;

    if (!painlessScriptId) {
      throw createTaskRunError(
        new Error(this.handleErrorMessage('Painless script id missing from mapping.')),
        this.errorSource
      );
    }

    return painlessScriptId;
  }

  private async isIndexAvailable(esClient: ElasticsearchClient) {
    this.logDebug('Checking index availability.');

    return esClient.cluster.health({
      index: this.destIndex,
      wait_for_status: 'green',
      timeout: '30s',
    });
  }

  public logDebug(message: string) {
    this.logger.debug(`[${this.destIndex}] ${message}`, {
      tags: ['cai-synchronization', this.destIndex],
    });
  }

  public handleErrorMessage(message: string) {
    const errorMessage = `[${this.destIndex}] Synchronization reindex failed. Error: ${message}`;

    this.logger.error(errorMessage, {
      tags: ['cai-synchronization', 'cai-synchronization-error', this.destIndex],
    });

    return errorMessage;
  }

  public async cancel() {}
}
