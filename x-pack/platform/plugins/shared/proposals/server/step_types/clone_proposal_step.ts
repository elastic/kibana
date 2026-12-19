/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { cloneProposalStepCommonDefinition } from '@kbn/proposals-common';
import type { ProposalsService } from '../services/proposals_service';
import type { ProposalPrivilegesChecker } from '../services/check_proposal_privileges';
import { parseStepInput } from './parse_step_input';
import { toStepError } from './to_step_error';

export const getCloneProposalStepDefinition = ({
  getProposalsService,
  getSpaceId,
  privileges,
}: {
  getProposalsService: () => ProposalsService;
  getSpaceId: (request: KibanaRequest) => string;
  privileges: ProposalPrivilegesChecker;
}) =>
  createServerStepDefinition({
    ...cloneProposalStepCommonDefinition,
    handler: async (context) => {
      try {
        const input = parseStepInput(cloneProposalStepCommonDefinition.inputSchema, context.input);
        const request = context.contextManager.getFakeRequest();
        const spaceId = getSpaceId(request);

        await privileges.assertCanManage(request);

        const proposalId = await getProposalsService().clone(
          {
            id: input.proposalId,
            executionError: input.executionError,
          },
          spaceId,
          context.contextManager.getFakeRequest()
        );

        context.logger.debug(`Proposal ${input.proposalId} was superseded by ${proposalId}`);

        return { output: { proposalId } };
      } catch (error) {
        throw toStepError(error, 'Failed to clone proposal');
      }
    },
  });
