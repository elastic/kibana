/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { AuditLogger } from '@kbn/core-security-server';
import { MAX_SEARCHABLE_AI_INDICES } from '../../common/constants';
import type {
  AiIndexItem,
  AiIndexReadScope,
  DescribeAiIndexResponse,
  QueryAiIndicesRequest,
  QueryAiIndicesResponse,
} from '../../common/http_api/ai_indices';
import { AiIndexAuditAction, aiIndexAuditEvent } from '../audit/audit_events';
import { describeAiIndex } from './describe';
import { exportAiIndex, type AiIndexExport } from './export';
import { AiIndexNotFoundError, AiIndexNotReadableError } from './errors';
import {
  filterReadableAiIndices,
  probeAiIndices,
  type ProbedAiIndex,
} from './filter_readable_ai_indices';
import { queryAiIndices } from './query';
import { searchAiIndices, type AiIndexSearchResult, type SearchAiIndicesRequest } from './search';
import type { AiIndexService } from './service';

export type { AiIndexSearchResult, SearchAiIndicesRequest } from './search';

/** The error a read of an AI index fails with when its readability probe failed. */
const toReadError = (
  aiIndexId: string,
  { privilege, reason }: NonNullable<ProbedAiIndex['failure']>
): Error =>
  privilege
    ? new AiIndexNotReadableError(aiIndexId)
    : new Error(`AI index '${aiIndexId}' is not available: ${reason}`);

/** An export, and whether the AI index it is of is managed. */
export interface AiIndexExportResult extends AiIndexExport {
  managed: boolean;
}

/** Caller-scoped AI-index reads. One instance per request; shared by HTTP routes and agent tools. */
export interface AiIndexDataReadServiceApi {
  query(request: QueryAiIndicesRequest): Promise<QueryAiIndicesResponse>;
  /** Throws `AiIndexNotFoundError` for an unknown id, `AiIndexNotReadableError` when the caller cannot read the backing index. */
  describe(id: string, scope?: AiIndexReadScope): Promise<DescribeAiIndexResponse>;
  /** Every live Knowledge Indicator of an AI Index, read a page at a time. Throws as `describe` does. */
  export(id: string, scope?: AiIndexReadScope): Promise<AiIndexExportResult>;
  /**
   * The AI Indices registered in this space whose backing index the caller can read. An empty
   * backing index still counts. Left out when the caller cannot read it, or when the check itself
   * failed.
   */
  list(): Promise<AiIndexItem[]>;
  /** The AI Indices among `ids` that the caller can read, by the same rule as `list`. Unknown ids are left out. */
  listByIds(ids: readonly string[]): Promise<AiIndexItem[]>;
  /** Hybrid search over the readable AI Indices in this space, scoped to `userId`. */
  search(request: SearchAiIndicesRequest): Promise<AiIndexSearchResult[]>;
}

export class AiIndexDataReadService implements AiIndexDataReadServiceApi {
  constructor(
    private readonly deps: {
      esClient: ElasticsearchClient;
      spaceId: string;
      auditLogger: AuditLogger;
      aiIndexService: Pick<AiIndexService, 'get' | 'list' | 'listByIds' | 'listSearchTargets'>;
      logger: Logger;
      isMemoryEnabled: () => Promise<boolean>;
    }
  ) {}

  async query(request: QueryAiIndicesRequest): Promise<QueryAiIndicesResponse> {
    const { esClient, spaceId, auditLogger, aiIndexService, logger } = this.deps;
    try {
      const aiIndices = await aiIndexService.listSearchTargets(spaceId, {
        size: MAX_SEARCHABLE_AI_INDICES,
      });
      if (aiIndices.length >= MAX_SEARCHABLE_AI_INDICES) {
        logger.warn(
          `Space '${spaceId}' reached the limit of ${MAX_SEARCHABLE_AI_INDICES} searchable AI indices. Queries on any beyond the limit can return inactive, expired or superseded Knowledge Indicators.`
        );
      }
      const aiIndexDests = aiIndices.map(({ dest }) => dest);
      const response = await queryAiIndices({ esClient, spaceId, aiIndexDests, ...request });
      auditLogger.log(aiIndexAuditEvent({ action: AiIndexAuditAction.QUERY }));
      return response;
    } catch (error) {
      auditLogger.log(aiIndexAuditEvent({ action: AiIndexAuditAction.QUERY, error }));
      throw error;
    }
  }

  /** Throws unless the caller can read the backing index. */
  private async assertReadable(aiIndex: AiIndexItem): Promise<void> {
    const { esClient, logger } = this.deps;
    const [{ failure }] = await probeAiIndices({ esClient, aiIndices: [aiIndex], logger });
    if (failure === undefined) {
      return;
    }
    throw toReadError(aiIndex.id, failure);
  }

  async describe(id: string, { userId }: AiIndexReadScope = {}): Promise<DescribeAiIndexResponse> {
    const { esClient, spaceId, auditLogger, aiIndexService, isMemoryEnabled } = this.deps;
    try {
      const [aiIndex, includeMemory] = await Promise.all([
        aiIndexService.get(id, spaceId),
        isMemoryEnabled(),
      ]);
      await this.assertReadable(aiIndex);
      const response = await describeAiIndex({
        esClient,
        aiIndex,
        spaceId,
        userId,
        includeMemory,
      });
      auditLogger.log(aiIndexAuditEvent({ action: AiIndexAuditAction.DESCRIBE, id }));
      return { response };
    } catch (error) {
      auditLogger.log(aiIndexAuditEvent({ action: AiIndexAuditAction.DESCRIBE, id, error }));
      throw error;
    }
  }

  async export(id: string, { userId }: AiIndexReadScope = {}): Promise<AiIndexExportResult> {
    const { esClient, spaceId, auditLogger, aiIndexService } = this.deps;
    try {
      const aiIndex = await aiIndexService.get(id, spaceId);
      await this.assertReadable(aiIndex);
      const snapshot = await exportAiIndex({ esClient, spaceId, aiIndex, userId });
      auditLogger.log(aiIndexAuditEvent({ action: AiIndexAuditAction.EXPORT, id }));
      return {
        ...snapshot,
        items: this.auditingLaterReads(id, snapshot.items),
        managed: aiIndex.managed,
      };
    } catch (error) {
      auditLogger.log(aiIndexAuditEvent({ action: AiIndexAuditAction.EXPORT, id, error }));
      throw error;
    }
  }

  /** An export is audited once its first page is read. A later page that fails is audited here. */
  private async *auditingLaterReads(
    id: string,
    items: AiIndexExport['items']
  ): AiIndexExport['items'] {
    try {
      yield* items;
    } catch (error) {
      this.deps.auditLogger.log(
        aiIndexAuditEvent({ action: AiIndexAuditAction.EXPORT, id, error })
      );
      throw error;
    }
  }

  async list(): Promise<AiIndexItem[]> {
    const { esClient, spaceId, auditLogger, aiIndexService, logger } = this.deps;
    try {
      const aiIndices = await aiIndexService.list(spaceId);
      const readable = await filterReadableAiIndices({ esClient, aiIndices, logger });
      auditLogger.log(aiIndexAuditEvent({ action: AiIndexAuditAction.LIST }));
      return readable;
    } catch (error) {
      auditLogger.log(aiIndexAuditEvent({ action: AiIndexAuditAction.LIST, error }));
      throw error;
    }
  }

  /** Audits a `get` of each requested id: a success when returned, a failure with the reason when left out. */
  async listByIds(ids: readonly string[]): Promise<AiIndexItem[]> {
    const { esClient, spaceId, auditLogger, aiIndexService, logger } = this.deps;
    try {
      const aiIndices = await aiIndexService.listByIds(ids, spaceId);
      const probed = await probeAiIndices({ esClient, aiIndices, logger });

      const found = new Set(aiIndices.map(({ id }) => id));
      for (const id of new Set(ids)) {
        if (!found.has(id)) {
          auditLogger.log(
            aiIndexAuditEvent({
              action: AiIndexAuditAction.GET,
              id,
              error: new AiIndexNotFoundError(id),
            })
          );
        }
      }

      return probed.flatMap(({ aiIndex, failure }) => {
        const { id } = aiIndex;
        if (failure === undefined) {
          auditLogger.log(aiIndexAuditEvent({ action: AiIndexAuditAction.GET, id }));
          return [aiIndex];
        }
        auditLogger.log(
          aiIndexAuditEvent({ action: AiIndexAuditAction.GET, id, error: toReadError(id, failure) })
        );
        return [];
      });
    } catch (error) {
      auditLogger.log(aiIndexAuditEvent({ action: AiIndexAuditAction.GET, error }));
      throw error;
    }
  }

  async search(request: SearchAiIndicesRequest): Promise<AiIndexSearchResult[]> {
    const { esClient, spaceId, auditLogger, aiIndexService, logger } = this.deps;
    try {
      const results = await searchAiIndices({
        esClient,
        aiIndexService,
        logger,
        spaceId,
        ...request,
      });
      auditLogger.log(aiIndexAuditEvent({ action: AiIndexAuditAction.QUERY }));
      return results;
    } catch (error) {
      auditLogger.log(aiIndexAuditEvent({ action: AiIndexAuditAction.QUERY, error }));
      throw error;
    }
  }
}
