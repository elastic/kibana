/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { createProposalStepCommonDefinition } from '@kbn/proposals-common';
import { ProposalInvalidGateError } from '../services/errors';
import { resolveExpiresAt } from './resolve_expires_at';
import type { ProposalsService } from '../services/proposals_service';
import type { ResolveProposalUser } from '../services/resolve_proposal_user';
import type { ResolveWorkerUser } from '../services/resolve_worker_user';
import type { ProposalPrivilegesChecker } from '../services/check_proposal_privileges';
import { parseStepInput } from './parse_step_input';
import { resolveStepUser } from './resolve_step_user';
import { toStepError } from './to_step_error';

/**
 * Calls the proposals service in-process. The workflow execution id comes from
 * the step context rather than the caller, so approving the proposal always
 * resumes the execution that actually created it.
 */
export const getCreateProposalStepDefinition = ({
  getProposalsService,
  getSpaceId,
  resolveUser,
  resolveWorkerUser,
  privileges,
}: {
  getProposalsService: () => ProposalsService;
  getSpaceId: (request: KibanaRequest) => string;
  resolveUser: ResolveProposalUser;
  resolveWorkerUser: ResolveWorkerUser;
  privileges: ProposalPrivilegesChecker;
}) =>
  createServerStepDefinition({
    ...createProposalStepCommonDefinition,
    handler: async (context) => {
      try {
        const input = parseStepInput(createProposalStepCommonDefinition.inputSchema, context.input);
        const workflowContext = context.contextManager.getContext();
        const workflowExecutionId = workflowContext.execution.id;
        // The step runs under the execution's own credentials, so the fake
        // request is what identifies the Worker that is proposing.
        const request = context.contextManager.getFakeRequest();
        const spaceId = getSpaceId(request);

        // Throws rather than degrading: a Worker without the privilege to write
        // proposals is a misconfiguration, and there is no recovery path worth
        // retrying.
        await privileges.assertCanManage(request);

        const user = await resolveStepUser({
          request,
          executionId: workflowExecutionId,
          spaceId,
          resolveUser,
          resolveWorkerUser,
        });

        if (input.gate === 'none' && input.expiresIn !== undefined) {
          throw new ProposalInvalidGateError(
            'A gateless proposal cannot carry expiresIn: nothing would settle it at the deadline'
          );
        }
        const shared = {
          conversationId: input.conversationId,
          title: input.title,
          comment: input.comment,
          actionWorkflowId: input.actionWorkflowId,
          actionInput: input.actionInput,
          impact: input.impact,
          category: input.category,
          confidence: input.confidence ?? 'medium',
          origin: input.origin,
          id: input.proposalId,
        };

        const proposal = await getProposalsService().create(
          // Gated unless the caller says otherwise, including a to-do: a Worker
          // that waits on the analyst has an execution parked on the decision.
          input.gate === 'none'
            ? { ...shared, gate: 'none' }
            : {
                ...shared,
                gate: 'workflow',
                expiresAt: resolveExpiresAt(input.expiresIn),
                workflowExecutionId,
              },
          {
            spaceId,
            request,
            // `execution.executedBy` is only ever a username, so it is the last
            // resort when the request yields no identity at all.
            user: user ?? {
              username: workflowContext.execution.executedBy ?? null,
              fullName: null,
              email: null,
            },
          }
        );

        // Fail closed when the action did not resolve: `create` swallows both a
        // workflow read failure and invalid `consts.actionMetadata` (which
        // includes a missing policy). Reading that as "auto-approval allowed"
        // would run an action whose author forbade it on nothing more than a
        // transient lookup error.
        const alwaysGate = !proposal.action || proposal.action.approvalPolicy === 'always-gate';

        context.logger.debug(
          `Created proposal ${proposal.id} for execution ${workflowExecutionId}`
        );

        return {
          output: {
            proposalId: proposal.id,
            rootProposalId: proposal.rootProposalId ?? proposal.id,
            status: proposal.status,
            category: proposal.category,
            alwaysGate,
            expiresAt: proposal.expiresAt,
          },
        };
      } catch (error) {
        throw toStepError(error, 'Failed to create proposal');
      }
    },
  });
