/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { getProposalStepCommonDefinition } from '@kbn/proposals-common';
import type { ProposalsService } from '../services/proposals_service';
import type { ProposalPrivilegesChecker } from '../services/check_proposal_privileges';
import { parseStepInput } from './parse_step_input';
import { toStepError } from './to_step_error';

export const getGetProposalStepDefinition = ({
  getProposalsService,
  getSpaceId,
  privileges,
}: {
  getProposalsService: () => ProposalsService;
  getSpaceId: (request: KibanaRequest) => string;
  privileges: ProposalPrivilegesChecker;
}) =>
  createServerStepDefinition({
    ...getProposalStepCommonDefinition,
    handler: async (context) => {
      try {
        const input = parseStepInput(getProposalStepCommonDefinition.inputSchema, context.input);
        const request = context.contextManager.getFakeRequest();
        const spaceId = getSpaceId(request);
        await privileges.assertCanRead(request);

        const proposal = await getProposalsService().get(input.proposalId, spaceId, request);

        return {
          output: {
            status: proposal.status,
            decision: proposal.decision,
            decidedBy: proposal.decidedBy,
            supersededBy: proposal.supersededBy,
            expiresAt: proposal.expiresAt,
            actionWorkflowId: proposal.actionWorkflowId,
            dismissReason: proposal.dismissReason,
            rationale: proposal.rationale,
          },
        };
      } catch (error) {
        throw toStepError(error, 'Failed to read proposal');
      }
    },
  });
