/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setTimeout as sleep } from 'node:timers/promises';
import type {
  ContextEnginePluginStart,
  SessionMemoryClient,
  RememberSessionMemoryInput,
} from '@kbn/context-engine-plugin/server';
import { RememberCapacityError } from '@kbn/context-engine-plugin/server';
import type { KibanaRequest } from '@kbn/core/server';
import type { ServerHandlerStepDefinition } from '@kbn/workflows-extensions/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import {
  recallProposalDecisionsStepCommonDefinition,
  rememberProposalDecisionStepCommonDefinition,
} from '../../common/step_types/proposal_decision_memory';
import { CLOSURE_ENTITY_NAME_FIELDS } from '../alert_triage/decision_recall_subject';
import {
  buildProposalDecisionMemory,
  getClosureAlertIds,
  getWorkerDecisionStatus,
  recallProposalDecisionMemories,
  warnOnMemoryFailure,
} from '../context_engine/proposal_decision_memory';
import { PROPOSAL_DECISION_MEMORY_FLAG } from '../feature_flags';
import type { WorkerServerContext } from '../workers';

type RememberDefinition = typeof rememberProposalDecisionStepCommonDefinition;
type RecallDefinition = typeof recallProposalDecisionsStepCommonDefinition;

const CLOSURE_ALERTS_MAX_BYTES = 4 * 1024 * 1024;
const REMEMBER_RETRY_DELAYS_MS = [250, 500, 1000];

const rememberWithBackoff = async (
  client: SessionMemoryClient,
  memory: RememberSessionMemoryInput,
  signal: AbortSignal
): Promise<void> => {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      await client.remember(memory);
      return;
    } catch (error) {
      const delay = REMEMBER_RETRY_DELAYS_MS[attempt];
      if (!(error instanceof RememberCapacityError) || delay === undefined) {
        throw error;
      }
      await sleep(delay, undefined, { signal });
    }
  }
};

export const getProposalDecisionMemoryStepDefinitions = ({
  getContextEngine,
  getProposalsPlugin,
  getWorkflowsManagement,
  getPrincipal,
  getFeatureFlag,
  isContextEngineEnabled,
  assertStarted,
  logger,
}: WorkerServerContext): readonly [
  ServerHandlerStepDefinition<
    RememberDefinition['inputSchema'],
    RememberDefinition['outputSchema']
  >,
  ServerHandlerStepDefinition<RecallDefinition['inputSchema'], RecallDefinition['outputSchema']>,
] => {
  const runAsWorkerWhenMemoryOn = async <T>(
    operation: string,
    request: KibanaRequest,
    fallback: T,
    run: (contextEngine: ContextEnginePluginStart, accountId: string) => Promise<T>
  ): Promise<T> => {
    try {
      const contextEngine = getContextEngine();
      if (!contextEngine || !getFeatureFlag(PROPOSAL_DECISION_MEMORY_FLAG)) {
        return fallback;
      }
      const principal = getPrincipal(request);
      if (principal?.type !== 'service_account' || !(await isContextEngineEnabled(request))) {
        return fallback;
      }
      assertStarted();
      return await run(contextEngine, principal.serviceAccountId);
    } catch (error) {
      warnOnMemoryFailure(logger, operation, error);
      return fallback;
    }
  };

  const readClosureAlerts = async (
    alertIds: string[] | undefined,
    spaceId: string,
    request: KibanaRequest
  ): Promise<readonly Record<string, unknown>[]> => {
    if (!alertIds?.length) {
      return [];
    }
    try {
      const workflows = getWorkflowsManagement();
      if (!workflows) {
        throw new Error('Workflows alert loader is unavailable');
      }
      const { alerts } = await workflows.loadAlertDocuments({
        request,
        alerts: { ids: alertIds, index: `.alerts-security.alerts-${spaceId}` },
        sourceIncludes: CLOSURE_ENTITY_NAME_FIELDS,
        maxBytes: CLOSURE_ALERTS_MAX_BYTES,
      });
      return alerts;
    } catch (error) {
      warnOnMemoryFailure(logger, 'load closure alert entities for', error);
      return [];
    }
  };

  return [
    createServerStepDefinition({
      ...rememberProposalDecisionStepCommonDefinition,
      handler: async ({ input, contextManager, abortSignal }) => {
        const request = contextManager.getFakeRequest();
        const queued = await runAsWorkerWhenMemoryOn(
          'save',
          request,
          false,
          async (contextEngine, accountId) => {
            const proposals = getProposalsPlugin();
            await proposals.getProposalPrivileges().assertCanRead(request);
            const { spaceId } = contextManager.getContext().workflow;
            const proposal = await proposals
              .getProposalsService()
              .get(input.proposalId, spaceId, request);
            if (getWorkerDecisionStatus(proposal, accountId) !== 'current') {
              return false;
            }
            const alerts = await readClosureAlerts(getClosureAlertIds(proposal), spaceId, request);
            await rememberWithBackoff(
              contextEngine.getSessionMemoryClient(request),
              buildProposalDecisionMemory(proposal, alerts),
              abortSignal
            );
            return true;
          }
        );
        return { output: { queued } };
      },
    }),
    createServerStepDefinition({
      ...recallProposalDecisionsStepCommonDefinition,
      handler: async ({ input, contextManager }) => {
        const request = contextManager.getFakeRequest();
        const text = await runAsWorkerWhenMemoryOn(
          'recall',
          request,
          '',
          async (contextEngine, accountId) => {
            const proposals = getProposalsPlugin();
            await proposals.getProposalPrivileges().assertCanRead(request);
            return recallProposalDecisionMemories({
              contextEngine,
              proposals: proposals.getProposalsService(),
              request,
              spaceId: contextManager.getContext().workflow.spaceId,
              accountId,
              input,
              logger,
            });
          }
        );
        return { output: { text } };
      },
    }),
  ];
};
