/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AnalyticsServiceSetup } from '@kbn/core/server';
import type { Logger } from '@kbn/logging';
import type { RecallStoreCounts } from '../recall/service';
import type {
  ContextEngineOutcome,
  MemoryCallOutcome,
  RecallStoreCountsPayload,
  RememberOperation,
  ReportAiIndexExportEventParams,
  ReportForgetEventParams,
  ReportKiVerificationEventParams,
  ReportKiWriteEventParams,
  ReportListMemoriesEventParams,
  ReportRecallEventParams,
  ReportRememberEventParams,
  ReportSaveEventParams,
} from './events';
import { CONTEXT_ENGINE_EVENT_TYPES, contextEngineServerEbtEvents } from './events';

export type KiWriteAction = 'create' | 'update' | 'delete' | 'restore';

export type ReportRecallInput =
  | {
      outcome: 'success';
      totalMs: number;
      tokensReturned: number;
      candidatesReranked: RecallStoreCounts;
      resultsReturned: RecallStoreCounts;
    }
  | {
      outcome: 'failure';
      totalMs: number;
      errorType: string;
    };

const toStoreCountsPayload = ({
  total,
  sessionEvents,
  sessionMemory,
  aiIndex,
}: RecallStoreCounts): RecallStoreCountsPayload => ({
  total,
  session_events: { total: sessionEvents },
  session_memory: { total: sessionMemory },
  ai_index: { total: aiIndex },
});

const toRecallEventParams = (input: ReportRecallInput): ReportRecallEventParams => {
  switch (input.outcome) {
    case 'success':
      return {
        outcome: input.outcome,
        total_ms: input.totalMs,
        tokens_returned: input.tokensReturned,
        candidates_reranked: toStoreCountsPayload(input.candidatesReranked),
        results_returned: toStoreCountsPayload(input.resultsReturned),
      };
    case 'failure':
      return {
        outcome: input.outcome,
        total_ms: input.totalMs,
        error_type: input.errorType,
      };
    default: {
      const exhaustive: never = input;
      throw new Error(`Unsupported recall outcome: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const KI_EVENT_TYPE_BY_ACTION: Record<KiWriteAction, string> = {
  create: CONTEXT_ENGINE_EVENT_TYPES.KiCreate,
  update: CONTEXT_ENGINE_EVENT_TYPES.KiUpdate,
  delete: CONTEXT_ENGINE_EVENT_TYPES.KiDelete,
  restore: CONTEXT_ENGINE_EVENT_TYPES.KiRestore,
};

/**
 * Server-side analytics wrapper for Context Engine telemetry.
 *
 * Owns EBT event type registration and reporting for KI writes,
 * KI verification outcomes, memory calls, recall calls, and AI index exports.
 * Payloads never contain KI, memory, or recall free text. A reporting failure
 * never propagates to the caller.
 */
export class ContextEngineAnalyticsService {
  constructor(
    private readonly analytics: AnalyticsServiceSetup,
    private readonly logger: Logger
  ) {}

  registerContextEngineEventTypes(): void {
    contextEngineServerEbtEvents.forEach((eventConfig) => {
      this.analytics.registerEventType(eventConfig);
    });
  }

  reportKiWrite({
    action,
    aiIndexId,
    managed,
    outcome,
    errorType,
  }: {
    action: KiWriteAction;
    aiIndexId: string;
    managed?: boolean;
    outcome: ContextEngineOutcome;
    errorType?: string;
  }): void {
    try {
      this.analytics.reportEvent<ReportKiWriteEventParams>(KI_EVENT_TYPE_BY_ACTION[action], {
        ai_index_id: aiIndexId,
        ...(managed !== undefined && { managed }),
        outcome,
        ...(errorType !== undefined && { error_type: errorType }),
      });
    } catch (error) {
      // Do not fail the write if telemetry fails
      this.logger.debug(`Failed to report KI ${action} telemetry event`, { error });
    }
  }

  reportKiVerification({
    outcome,
    passed,
    verifiersRun,
    failedVerifierIds,
    failedWorkflowVerifierCount,
    workflowId,
    aiIndexId,
    errorType,
  }: {
    outcome: ContextEngineOutcome;
    passed?: boolean;
    verifiersRun?: number;
    failedVerifierIds?: string[];
    failedWorkflowVerifierCount?: number;
    workflowId?: string;
    aiIndexId?: string;
    errorType?: string;
  }): void {
    try {
      this.analytics.reportEvent<ReportKiVerificationEventParams>(
        CONTEXT_ENGINE_EVENT_TYPES.KiVerification,
        {
          outcome,
          ...(passed !== undefined && { passed }),
          ...(verifiersRun !== undefined && { verifiers_run: verifiersRun }),
          ...(failedVerifierIds !== undefined &&
            failedVerifierIds.length > 0 && { failed_verifier_ids: failedVerifierIds }),
          ...(failedWorkflowVerifierCount !== undefined &&
            failedWorkflowVerifierCount > 0 && {
              failed_workflow_verifier_count: failedWorkflowVerifierCount,
            }),
          ...(workflowId !== undefined && { workflow_id: workflowId }),
          ...(aiIndexId !== undefined && { ai_index_id: aiIndexId }),
          ...(errorType !== undefined && { error_type: errorType }),
        }
      );
    } catch (error) {
      this.logger.debug('Failed to report KI verification telemetry event', { error });
    }
  }

  reportRemember({
    outcome,
    totalMs,
    operation,
    errorType,
  }: {
    outcome: MemoryCallOutcome;
    totalMs: number;
    operation: RememberOperation;
    errorType?: string;
  }): void {
    try {
      this.analytics.reportEvent<ReportRememberEventParams>(CONTEXT_ENGINE_EVENT_TYPES.Remember, {
        outcome,
        total_ms: totalMs,
        operation,
        ...(errorType !== undefined && { error_type: errorType }),
      });
    } catch (error) {
      this.logger.debug('Failed to report remember telemetry event', { error });
    }
  }

  reportSaveEvent({
    outcome,
    totalMs,
    eventsSaved,
    eventsFailed,
    errorType,
  }: {
    outcome: MemoryCallOutcome;
    totalMs: number;
    eventsSaved?: number;
    eventsFailed?: number;
    errorType?: string;
  }): void {
    try {
      this.analytics.reportEvent<ReportSaveEventParams>(CONTEXT_ENGINE_EVENT_TYPES.SaveEvent, {
        outcome,
        total_ms: totalMs,
        ...(eventsSaved !== undefined && { events_saved: eventsSaved }),
        ...(eventsFailed !== undefined && { events_failed: eventsFailed }),
        ...(errorType !== undefined && { error_type: errorType }),
      });
    } catch (error) {
      this.logger.debug('Failed to report save event telemetry event', { error });
    }
  }

  reportForget({
    outcome,
    totalMs,
    memoriesForgotten,
    memoriesAlreadyForgotten,
    memoriesNotFound,
    memoriesFailed,
    errorType,
  }: {
    outcome: MemoryCallOutcome;
    totalMs: number;
    memoriesForgotten?: number;
    memoriesAlreadyForgotten?: number;
    memoriesNotFound?: number;
    memoriesFailed?: number;
    errorType?: string;
  }): void {
    try {
      this.analytics.reportEvent<ReportForgetEventParams>(CONTEXT_ENGINE_EVENT_TYPES.Forget, {
        outcome,
        total_ms: totalMs,
        ...(memoriesForgotten !== undefined && { memories_forgotten: memoriesForgotten }),
        ...(memoriesAlreadyForgotten !== undefined && {
          memories_already_forgotten: memoriesAlreadyForgotten,
        }),
        ...(memoriesNotFound !== undefined && { memories_not_found: memoriesNotFound }),
        ...(memoriesFailed !== undefined && { memories_failed: memoriesFailed }),
        ...(errorType !== undefined && { error_type: errorType }),
      });
    } catch (error) {
      this.logger.debug('Failed to report forget telemetry event', { error });
    }
  }

  reportListMemories({
    outcome,
    totalMs,
    sessionScoped,
    memoriesReturned,
    limitReached,
    errorType,
  }: {
    outcome: MemoryCallOutcome;
    totalMs: number;
    sessionScoped: boolean;
    memoriesReturned?: number;
    limitReached?: boolean;
    errorType?: string;
  }): void {
    try {
      this.analytics.reportEvent<ReportListMemoriesEventParams>(
        CONTEXT_ENGINE_EVENT_TYPES.ListMemories,
        {
          outcome,
          total_ms: totalMs,
          session_scoped: sessionScoped,
          ...(memoriesReturned !== undefined && { memories_returned: memoriesReturned }),
          ...(limitReached !== undefined && { limit_reached: limitReached }),
          ...(errorType !== undefined && { error_type: errorType }),
        }
      );
    } catch (error) {
      this.logger.debug('Failed to report list memories telemetry event', { error });
    }
  }

  reportAiIndexExport({
    aiIndexId,
    managed,
    outcome,
    totalMs,
    itemsWritten,
    bytesWritten,
    errorType,
  }: {
    aiIndexId: string;
    managed?: boolean;
    outcome: ContextEngineOutcome;
    totalMs: number;
    itemsWritten?: number;
    bytesWritten?: number;
    errorType?: string;
  }): void {
    try {
      this.analytics.reportEvent<ReportAiIndexExportEventParams>(
        CONTEXT_ENGINE_EVENT_TYPES.AiIndexExport,
        {
          ai_index_id: aiIndexId,
          ...(managed !== undefined && { managed }),
          outcome,
          total_ms: totalMs,
          ...(itemsWritten !== undefined && { items_written: itemsWritten }),
          ...(bytesWritten !== undefined && { bytes_written: bytesWritten }),
          ...(errorType !== undefined && { error_type: errorType }),
        }
      );
    } catch (error) {
      this.logger.debug('Failed to report AI index export telemetry event', { error });
    }
  }

  reportRecall(input: ReportRecallInput): void {
    try {
      this.analytics.reportEvent<ReportRecallEventParams>(
        CONTEXT_ENGINE_EVENT_TYPES.Recall,
        toRecallEventParams(input)
      );
    } catch (error) {
      this.logger.debug('Failed to report recall telemetry event', { error });
    }
  }
}
