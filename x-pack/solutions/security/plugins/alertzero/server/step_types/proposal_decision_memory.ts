/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ContextEnginePluginStart } from '@kbn/context-engine-plugin/server';
import { MemoryForbiddenError } from '@kbn/context-engine-plugin/server';
import type { CoreStart, KibanaRequest, Logger } from '@kbn/core/server';
import type { ProposalsPluginStart } from '@kbn/proposals-plugin/server';
import { ProposalNotFoundError } from '@kbn/proposals-plugin/server';
import type { ServerHandlerStepDefinition } from '@kbn/workflows-extensions/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import {
  recallProposalDecisionsStepCommonDefinition,
  rememberProposalDecisionStepCommonDefinition,
} from '../../common/step_types/proposal_decision_memory';
import {
  buildProposalDecisionMemory,
  getWorkerDecisionStatus,
  isMemoryUnavailableError,
  recallProposalDecisionMemories,
} from '../context_engine/proposal_decision_memory';

interface DecisionMemoryStepDependencies {
  getContextEngine: () => ContextEnginePluginStart | undefined;
  getProposals: () => ProposalsPluginStart;
  getPrincipal: CoreStart['security']['authc']['getPrincipal'];
  isEnabled: () => boolean;
  logger: Logger;
}

type RememberDefinition = typeof rememberProposalDecisionStepCommonDefinition;
type RecallDefinition = typeof recallProposalDecisionsStepCommonDefinition;

export const getProposalDecisionMemoryStepDefinitions = ({
  getContextEngine,
  getProposals,
  getPrincipal,
  isEnabled,
  logger,
}: DecisionMemoryStepDependencies): readonly [
  ServerHandlerStepDefinition<
    RememberDefinition['inputSchema'],
    RememberDefinition['outputSchema']
  >,
  ServerHandlerStepDefinition<RecallDefinition['inputSchema'], RecallDefinition['outputSchema']>,
] => {
  const warnOnMemoryFailure = (operation: string, error: unknown): void => {
    if (isMemoryUnavailableError(error)) {
      return;
    }
    logger.warn(`AlertZero could not ${operation} proposal decision memory`, {
      error: {
        type: error instanceof Error ? error.name : 'UnknownError',
        ...(error instanceof MemoryForbiddenError && { message: error.message }),
      },
    });
  };

  const runWithMemory = async <T>(
    operation: string,
    request: KibanaRequest,
    fallback: T,
    run: (contextEngine: ContextEnginePluginStart, accountId: string) => Promise<T>
  ): Promise<T> => {
    try {
      const contextEngine = getContextEngine();
      if (!contextEngine || !isEnabled()) {
        return fallback;
      }
      const principal = getPrincipal(request);
      if (principal?.type !== 'service_account') {
        return fallback;
      }
      return await run(contextEngine, principal.serviceAccountId);
    } catch (error) {
      warnOnMemoryFailure(operation, error);
      return fallback;
    }
  };

  return [
    createServerStepDefinition({
      ...rememberProposalDecisionStepCommonDefinition,
      handler: async ({ input, contextManager }) => {
        const request = contextManager.getFakeRequest();
        const queued = await runWithMemory(
          'save',
          request,
          false,
          async (contextEngine, accountId) => {
            const proposals = getProposals();
            await proposals.getProposalPrivileges().assertCanRead(request);
            const { spaceId } = contextManager.getContext().workflow;
            const proposal = await proposals
              .getProposalsService()
              .get(input.proposalId, spaceId, request);
            if (getWorkerDecisionStatus(proposal, accountId) !== 'current') {
              return false;
            }
            await contextEngine
              .getSessionMemoryClient(request)
              .remember(buildProposalDecisionMemory(proposal));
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
        const text = await runWithMemory(
          'recall',
          request,
          '',
          async (contextEngine, accountId) => {
            const proposals = getProposals();
            await proposals.getProposalPrivileges().assertCanRead(request);
            const { spaceId } = contextManager.getContext().workflow;
            return recallProposalDecisionMemories(
              contextEngine.getRecallClient(request),
              input.subject,
              input.sessionId,
              async ({ proposalId, investigationId }) => {
                try {
                  const proposal = await proposals
                    .getProposalsService()
                    .get(proposalId, spaceId, request);
                  if (
                    proposal.conversationId !== investigationId ||
                    (input.decision !== undefined && proposal.decision !== input.decision) ||
                    (input.actionWorkflowId !== undefined &&
                      proposal.actionWorkflowId !== input.actionWorkflowId)
                  ) {
                    return 'skip';
                  }
                  return getWorkerDecisionStatus(proposal, accountId);
                } catch (error) {
                  if (!(error instanceof ProposalNotFoundError)) {
                    warnOnMemoryFailure('verify recalled', error);
                  }
                  return 'skip';
                }
              },
              async (memoryId) => {
                // A background remember can finish after the reopen listener looked for it.
                try {
                  const results = await contextEngine
                    .getSessionMemoryClient(request)
                    .forget({ ids: [memoryId] });
                  if (results.some(({ outcome }) => outcome === 'failed')) {
                    logger.warn('AlertZero could not forget superseded proposal decision memory');
                  }
                } catch (error) {
                  warnOnMemoryFailure('forget superseded', error);
                }
              }
            );
          }
        );
        return { output: { text } };
      },
    }),
  ];
};
