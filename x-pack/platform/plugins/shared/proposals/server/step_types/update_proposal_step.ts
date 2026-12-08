/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { AuditEvent, AuditLogger } from '@kbn/core-security-server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { updateProposalStepCommonDefinition } from '@kbn/proposals-common';
import { proposalActionAuditEvent } from '../audit/audit_events';
import type { ProposalsService } from '../services/proposals_service';
import type { ResolveProposalUser } from '../services/resolve_proposal_user';
import type { ResolveWorkerUser } from '../services/resolve_worker_user';
import type { ProposalPrivilegesChecker } from '../services/check_proposal_privileges';
import { getWorkflowCaller } from './get_workflow_caller';
import { parseStepInput } from './parse_step_input';
import { resolveStepUser } from './resolve_step_user';
import { toStepError } from './to_step_error';

type GetAuditLogger = (request: KibanaRequest) => Promise<AuditLogger | undefined>;

/** The step logger, narrowed to the one method the audit path uses. */
interface StepWarnLogger {
  warn(message: string): void;
}

/**
 * Audits an action starting or ending. Never throws: the update has already
 * landed, so a fault in auditing must not turn a written proposal into a
 * failed step.
 */
const auditAction = async (
  getAuditLogger: GetAuditLogger | undefined,
  request: KibanaRequest,
  event: AuditEvent,
  logger: StepWarnLogger
): Promise<void> => {
  try {
    const auditLogger = await getAuditLogger?.(request);
    auditLogger?.log(event);
  } catch (error) {
    logger.warn(`Failed to audit proposal action: ${error}`);
  }
};

export const getUpdateProposalStepDefinition = ({
  getProposalsService,
  getSpaceId,
  resolveUser,
  resolveWorkerUser,
  privileges,
  getAuditLogger,
}: {
  getProposalsService: () => ProposalsService;
  getSpaceId: (request: KibanaRequest) => string;
  resolveUser: ResolveProposalUser;
  resolveWorkerUser: ResolveWorkerUser;
  privileges: ProposalPrivilegesChecker;
  /** Optional so a caller without an audit service, as in tests, audits nothing. */
  getAuditLogger?: GetAuditLogger;
}) =>
  createServerStepDefinition({
    ...updateProposalStepCommonDefinition,
    handler: async (context) => {
      try {
        const input = parseStepInput(updateProposalStepCommonDefinition.inputSchema, context.input);
        const workflowContext = context.contextManager.getContext();
        const request = context.contextManager.getFakeRequest();
        const spaceId = getSpaceId(request);

        await privileges.assertCanManage(request);

        // The gate resolves each answer in a child that runs as whoever
        // answered, so the request is the attribution whenever it names a user.
        // It does not on every surface — an external resume runs under the
        // workflow runner — which is why the gate's own `respondedBy` is the
        // fallback rather than the other way round: any workflow can pass a
        // `decidedBy`, so it must never outrank the request. A blank
        // `decidedBy` means nobody answered the gate, so the Worker running it
        // auto-approved; only then is the Worker the decider, and only then is
        // the decision recorded as automatic.
        const { decidedBy: respondedBy } = input;
        const answered = !!respondedBy;
        const decisionMode =
          input.decision === undefined ? undefined : answered ? 'manual' : 'auto';
        const decidedBy =
          input.decision === undefined
            ? undefined
            : answered
              ? ((await resolveUser(request)) ?? {
                  username: respondedBy,
                  fullName: null,
                  email: null,
                })
              : await resolveStepUser({
                  request,
                  executionId: workflowContext.execution.id,
                  spaceId,
                  resolveUser,
                  resolveWorkerUser,
                });

        const proposal = await getProposalsService().update(
          {
            id: input.proposalId,
            status: input.status,
            decision: input.decision,
            decidedBy,
            decisionMode,
            dismissReason: input.dismissReason,
            rationale: input.rationale,
            executionError: input.executionError,
          },
          spaceId,
          getWorkflowCaller(workflowContext, request),
          // This step runs in the gate's resolve run, whose direct child is the action.
          { linkActionExecution: true }
        );

        const auditEvent = proposalActionAuditEvent(proposal);
        if (auditEvent) {
          await auditAction(getAuditLogger, request, auditEvent, context.logger);
        }

        return {
          output: {
            proposalId: proposal.id,
            status: proposal.status,
            decision: proposal.decision,
          },
        };
      } catch (error) {
        throw toStepError(error, 'Failed to update proposal');
      }
    },
  });
