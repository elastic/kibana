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
  type AgentBuilderPluginStart,
} from '@kbn/agent-builder-server';
import { ConversationRoundStatus } from '@kbn/agent-builder-common';
import { NIGHTSHIFT_INVESTIGATION_AGENT_ID } from '../../common';
import type { NightshiftInvestigationsClient } from '../client/investigations_client';
import { waitForCompletedRound } from '../investigation_round/round_loader';
import { emitInvestigationLifecycleEvent } from '../lib/emit_investigation_lifecycle_event';
import type { GetTriggerEmitter } from '../types';

const ROUND_LIFECYCLE_HOOK_ID = 'nightshift-round-lifecycle';
const MAX_FAILURE_REASON_LENGTH = 10_000;

interface RoundLifecycleDeps {
  getAgentBuilder: () => AgentBuilderPluginStart | undefined;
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
  const { getAgentBuilder, getInvestigationsClient, getTriggerEmitter, logger } = deps;

  const getEmittingRun = async (
    request: KibanaRequest,
    investigationId: string,
    workflowExecutionId: string | undefined
  ): Promise<string | undefined> => {
    if (!workflowExecutionId) return undefined;
    try {
      const { emitsLegacyEvents } = await getInvestigationsClient(request).getManagedRunInfo(
        investigationId,
        workflowExecutionId
      );
      return emitsLegacyEvents ? undefined : workflowExecutionId;
    } catch (error) {
      logger.debug(
        `Run ${workflowExecutionId} is not an investigation run of ${investigationId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return undefined;
    }
  };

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
    hooks: {
      [HookLifecycle.beforeAgent]: {
        mode: HookExecutionMode.blocking,
        handler: async (context) => {
          const { request, workflowExecutionId, roundExecutionIndex } = context;
          const investigationId = getInvestigationId(context);
          if (!investigationId || (roundExecutionIndex ?? 0) > 0) return;
          const executionId = await getEmittingRun(request, investigationId, workflowExecutionId);
          if (!executionId) return;
          await emit({ request, investigationId, executionId, status: 'running' });
        },
      },
      // Not blocking: the round is saved after the blocking hooks, and the trigger must follow it.
      [HookLifecycle.afterExecution]: {
        mode: HookExecutionMode.nonBlocking,
        requiresServiceAccountRequest: true,
        handler: async (context) => {
          const { request, workflowExecutionId, round, abortSignal } = context;
          const investigationId = getInvestigationId(context);
          if (!investigationId || round.status !== ConversationRoundStatus.completed) return;
          const executionId = await getEmittingRun(request, investigationId, workflowExecutionId);
          if (!executionId) return;
          const stored = await waitForCompletedRound({
            agentBuilder: getAgentBuilder(),
            request,
            conversationId: investigationId,
            roundId: round.id,
            logger,
            signal: abortSignal,
          });
          if (!stored) {
            logger.warn(
              `Round ${round.id} of investigation ${investigationId} was not stored as completed in time, so no completed event was emitted`
            );
            return;
          }
          void getInvestigationsClient(request).reportRunEnded(
            investigationId,
            executionId,
            'completed',
            round.model_usage
          );
          await emit({ request, investigationId, executionId, status: 'completed' });
        },
      },
      [HookLifecycle.afterExecutionFailure]: {
        mode: HookExecutionMode.blocking,
        handler: async (context) => {
          const { request, workflowExecutionId, roundId } = context;
          const investigationId = getInvestigationId(context);
          if (!investigationId) return;
          // The workflow's own failure path marks an investigation run, and knows why it failed.
          if (workflowExecutionId) {
            const managed = await getInvestigationsClient(request)
              .getManagedRunInfo(investigationId, workflowExecutionId)
              .then(
                () => true,
                () => false
              );
            if (managed) return;
          }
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
