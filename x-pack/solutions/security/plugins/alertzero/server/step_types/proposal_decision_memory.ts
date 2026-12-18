/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ContextEnginePluginStart } from '@kbn/context-engine-plugin/server';
import { ContextEngineDisabledError, MemoryDisabledError } from '@kbn/context-engine-plugin/server';
import type { CoreStart, KibanaRequest, Logger } from '@kbn/core/server';
import type { ProposalsPluginStart } from '@kbn/proposals-plugin/server';
import { ProposalNotFoundError } from '@kbn/proposals-plugin/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import {
  recallProposalDecisionsStep,
  rememberProposalDecisionStep,
} from '../../common/step_types/proposal_decision_memory';
import {
  buildProposalDecisionMemory,
  isCurrentWorkerDecision,
  recallProposalDecisionMemories,
} from '../context_engine/proposal_decision_memory';

interface DecisionMemoryStepDependencies {
  getContextEngine: () => ContextEnginePluginStart | undefined;
  getProposals: () => ProposalsPluginStart;
  getPrincipal: CoreStart['security']['authc']['getPrincipal'];
  isEnabled: () => boolean;
  logger: Logger;
}

export const getProposalDecisionMemoryStepDefinitions = ({
  getContextEngine,
  getProposals,
  getPrincipal,
  isEnabled,
  logger,
}: DecisionMemoryStepDependencies) => {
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
      if (!(error instanceof ContextEngineDisabledError || error instanceof MemoryDisabledError)) {
        logger.warn(`AlertZero could not ${operation} proposal decision memory`, {
          error: { type: error instanceof Error ? error.name : 'UnknownError' },
        });
      }
      return fallback;
    }
  };

  return [
    createServerStepDefinition({
      ...rememberProposalDecisionStep,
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
            if (!isCurrentWorkerDecision(proposal, accountId)) {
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
      ...recallProposalDecisionsStep,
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
              async (proposalId, investigationId, memoryId) => {
                const proposal = await proposals
                  .getProposalsService()
                  .get(proposalId, spaceId, request)
                  .catch((error) => {
                    if (error instanceof ProposalNotFoundError) {
                      return undefined;
                    }
                    throw error;
                  });
                if (!proposal || proposal.conversationId !== investigationId) {
                  return false;
                }
                if (isCurrentWorkerDecision(proposal, accountId)) {
                  return true;
                }
                // A background remember can finish after the reopen listener looked for it.
                // The proposal is authoritative even when the memory is still visible.
                if (proposal.supersededBy) {
                  await contextEngine.getSessionMemoryClient(request).forget({ ids: [memoryId] });
                }
                return false;
              }
            );
          }
        );
        return { output: { text } };
      },
    }),
  ] as const;
};
