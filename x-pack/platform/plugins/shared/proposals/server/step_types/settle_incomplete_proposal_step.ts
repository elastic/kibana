/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import {
  settleIncompleteProposalStatusSchema,
  settleIncompleteProposalStepCommonDefinition,
  undecidedEndStatus,
} from '@kbn/proposals-common';
import { ProposalNotFoundError } from '../services/errors/proposal_not_found_error';
import type { ProposalsService } from '../services/proposals_service';
import { getWorkflowCaller } from './get_workflow_caller';
import { parseStepInput } from './parse_step_input';
import { toStepError } from './to_step_error';

/**
 * Last-chance / incomplete settles that must succeed even when the execution
 * is running under a resumer who lacks `manage_proposals`. Privilege checks
 * live on the decide path (`checkDecidePrivileges` + `updateProposal`); this
 * step deliberately skips them so gate expiry, attempt-budget exhaustion, and
 * the workflow-level fallback can still leave the record terminal. In exchange
 * it may only settle a proposal its own run owns.
 */
export const getSettleIncompleteProposalStepDefinition = ({
  getProposalsService,
  getSpaceId,
}: {
  getProposalsService: () => ProposalsService;
  getSpaceId: (request: KibanaRequest) => string;
}) =>
  createServerStepDefinition({
    ...settleIncompleteProposalStepCommonDefinition,
    handler: async (context) => {
      let settling: { proposalId: string; status?: 'failed' | 'expired' | 'aborted' } | undefined;
      try {
        const input = parseStepInput(
          settleIncompleteProposalStepCommonDefinition.inputSchema,
          context.input
        );
        settling = input;
        const workflowContext = context.contextManager.getContext();
        const request = context.contextManager.getFakeRequest();
        const spaceId = getSpaceId(request);
        const service = getProposalsService();

        // Same adopt the loop does before every write: a revision appended
        // while the gate was parked would leave the carried id superseded.
        const latest = await service.getLatestRevision(input.proposalId, spaceId);
        const proposal = await service.get(latest.proposalId, spaceId, request);

        // Something else already closed the proposal without a decision, such as the orphan
        // sweep after a cancelled gate. Rewriting it would conflict and fail the run. Settled
        // outcomes (`failed`, `succeeded`, `no_action`) still conflict, so a late settle can't
        // rewrite what an action did.
        if (proposal.status === 'expired' || proposal.status === 'aborted') {
          return {
            output: {
              proposalId: latest.proposalId,
              status: proposal.status,
              decision: proposal.decision,
            },
          };
        }

        const status =
          input.status ??
          (proposal.decision !== undefined ? 'failed' : undecidedEndStatus(proposal, Date.now()));
        // Kept so that a proposal deleted before the write still reports this status.
        settling = { proposalId: input.proposalId, status };

        const updated = await service.update(
          {
            id: latest.proposalId,
            status,
            executionError: input.executionError,
          },
          spaceId,
          getWorkflowCaller(workflowContext, request),
          { unprivileged: true }
        );

        return {
          output: {
            proposalId: updated.id,
            status: settleIncompleteProposalStatusSchema.parse(updated.status),
            decision: updated.decision,
          },
        };
      } catch (error) {
        // The proposal was deleted with its conversation while the gate was parked, whether
        // before the lookup or between the lookup and the write: nothing is left to settle, and
        // failing would end an expired gate as a failed run.
        if (error instanceof ProposalNotFoundError && settling !== undefined) {
          return {
            output: { proposalId: settling.proposalId, status: settling.status ?? 'expired' },
          };
        }
        throw toStepError(error, 'Failed to settle incomplete proposal');
      }
    },
  });
