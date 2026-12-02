/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import {
  HookExecutionMode,
  HookLifecycle,
  type AgentBuilderPluginSetup,
} from '@kbn/agent-builder-server';
import { ConversationRoundStatus } from '@kbn/agent-builder-common';
import { NIGHTSHIFT_INVESTIGATION_AGENT_ID } from '../../common';
import type { NightshiftInvestigationsClient } from '../client/investigations_client';
import { emitInvestigationLifecycleEvent } from '../lib/emit_investigation_lifecycle_event';
import type { GetTriggerEmitter } from '../types';

const ROUND_LIFECYCLE_HOOK_ID = 'nightshift-round-lifecycle';

/** Above the findings recorder, so the verdict exists before the round reports completed. */
const ROUND_LIFECYCLE_PRIORITY = 10;
const MAX_FAILURE_REASON_LENGTH = 10_000;

interface RoundLifecycleDeps {
  getInvestigationsClient: (request: KibanaRequest) => NightshiftInvestigationsClient;
  getTriggerEmitter: GetTriggerEmitter;
  logger: Logger;
}

const getInvestigationId = ({
  agentId,
  conversationId,
  conversationAccess,
}: {
  agentId?: string;
  conversationId?: string;
  conversationAccess: string;
}): string | undefined =>
  agentId === NIGHTSHIFT_INVESTIGATION_AGENT_ID && conversationAccess !== 'readOnly'
    ? conversationId
    : undefined;

const describeFailure = ({ error, aborted }: { error: Error; aborted: boolean }): string =>
  (
    (aborted
      ? i18n.translate('xpack.nightshiftInvestigations.round.abortedErrorMessage', {
          defaultMessage: 'Investigation was stopped',
        })
      : error.message.trim()) ||
    i18n.translate('xpack.nightshiftInvestigations.round.failureErrorMessage', {
      defaultMessage: 'Investigation failed',
    })
  ).slice(0, MAX_FAILURE_REASON_LENGTH);

export const registerRoundLifecycleHooks = ({
  agentBuilder,
  deps,
}: {
  agentBuilder: AgentBuilderPluginSetup;
  deps: RoundLifecycleDeps;
}): void => {
  const { getInvestigationsClient, getTriggerEmitter, logger } = deps;

  // The started and completed triggers are public and have only ever come from workflow runs.
  const emit = async ({
    request,
    investigationId,
    executionId,
    status,
  }: {
    request: KibanaRequest;
    investigationId: string;
    executionId: string;
    status: 'running' | 'completed';
  }) => {
    try {
      const emitter = getTriggerEmitter(request);
      if (!emitter) return;
      await emitInvestigationLifecycleEvent({
        client: getInvestigationsClient(request),
        emitter,
        investigationId,
        executionId,
        status,
      });
    } catch (error) {
      logger.warn(
        `Could not emit the ${status} event for investigation ${investigationId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  };

  agentBuilder.hooks.register({
    id: ROUND_LIFECYCLE_HOOK_ID,
    priority: ROUND_LIFECYCLE_PRIORITY,
    hooks: {
      [HookLifecycle.beforeAgent]: {
        mode: HookExecutionMode.blocking,
        handler: async (context) => {
          const { request, workflowExecutionId, roundExecutionIndex } = context;
          const investigationId = getInvestigationId(context);
          if (!investigationId || !workflowExecutionId || (roundExecutionIndex ?? 0) > 0) return;
          await emit({
            request,
            investigationId,
            executionId: workflowExecutionId,
            status: 'running',
          });
        },
      },
      [HookLifecycle.afterExecution]: {
        mode: HookExecutionMode.blocking,
        handler: async (context) => {
          const { request, workflowExecutionId, round } = context;
          const investigationId = getInvestigationId(context);
          if (
            !investigationId ||
            !workflowExecutionId ||
            round.status !== ConversationRoundStatus.completed
          ) {
            return;
          }
          void getInvestigationsClient(request).reportRunEnded(
            investigationId,
            workflowExecutionId,
            'completed',
            round.model_usage
          );
          await emit({
            request,
            investigationId,
            executionId: workflowExecutionId,
            status: 'completed',
          });
        },
      },
      [HookLifecycle.afterExecutionFailure]: {
        mode: HookExecutionMode.blocking,
        handler: async (context) => {
          const { request, workflowExecutionId, roundId } = context;
          const investigationId = getInvestigationId(context);
          // A workflow round is marked by the workflow's failure path, which knows why the run failed.
          if (!investigationId || workflowExecutionId) return;
          try {
            await getInvestigationsClient(request).markRoundFailed({
              investigationId,
              roundId,
              reason: describeFailure(context),
            });
          } catch (error) {
            logger.warn(
              `Could not mark the round of investigation ${investigationId} as failed: ${
                error instanceof Error ? error.message : String(error)
              }`
            );
          }
        },
      },
    },
  });
};
