/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AuditLogger, ElasticsearchClient, Logger } from '@kbn/core/server';
import type { AiIndexItem } from '../../common/http_api/ai_indices';
import { AiIndexAuditAction, kiAuditEvent } from '../audit/audit_events';
import { withKiWriteTelemetry } from '../step_types/helpers';
import type { ContextEngineAnalyticsService } from '../telemetry';
import { buildKiApiWriter, softDeleteKi } from './ki_write';

interface DeleteKiParams {
  aiIndexId: string;
  kiId: string;
  backingIndex?: string;
  spaceId: string;
  esClient: ElasticsearchClient;
  getAiIndex: (id: string) => Promise<AiIndexItem>;
  isMemoryEnabled: () => Promise<boolean>;
  auditLogger: AuditLogger;
  analyticsService: Pick<ContextEngineAnalyticsService, 'reportKiWrite'>;
  logger: Logger;
}

export const deleteKi = async ({
  aiIndexId,
  kiId,
  backingIndex,
  spaceId,
  esClient,
  getAiIndex,
  isMemoryEnabled,
  auditLogger,
  analyticsService,
  logger,
}: DeleteKiParams): Promise<{ id: string; alreadyDeleted: boolean }> => {
  const action = AiIndexAuditAction.KI_DELETE;
  try {
    const { output } = await withKiWriteTelemetry({
      action: 'delete',
      aiIndexId,
      analyticsService,
      logger,
      run: async (setManaged) => {
        const { dest, managed } = await getAiIndex(aiIndexId);
        setManaged(managed);
        const result = await softDeleteKi(esClient, {
          aiIndexId,
          dest,
          kiId,
          writer: buildKiApiWriter('delete', spaceId),
          deleteLinkedRelationships: await isMemoryEnabled(),
          backingIndex,
        });
        return { output: result };
      },
    });
    for (const deletedKiId of [kiId, ...output.deletedRelationshipIds]) {
      auditLogger.log(kiAuditEvent({ action, aiIndexId, kiId: deletedKiId }));
    }
    return { id: output.id, alreadyDeleted: output.alreadyDeleted };
  } catch (error) {
    auditLogger.log(kiAuditEvent({ action, aiIndexId, kiId, error }));
    throw error;
  }
};
