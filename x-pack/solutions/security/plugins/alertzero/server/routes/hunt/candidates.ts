/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CandidatesResponse } from '@kbn/alertzero-common';
import { API_VERSIONS, CandidatesRequestBody, INTERNAL_API_ACCESS } from '@kbn/alertzero-common';
import type { KibanaRequest } from '@kbn/core/server';
import {
  MAX_PROPOSALS_PAGE_OFFSET,
  MAX_PROPOSALS_PAGE_SIZE,
  OPEN_PROPOSAL_STATUSES,
} from '@kbn/proposals-common';
import type { ProposalsPluginStart } from '@kbn/proposals-plugin/server';
import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import { ALERTZERO_API_PRIVILEGE_READ, CANDIDATES_URL } from '../../../common/constants';
import { buildCandidateQuery } from '../../services/watches/hunt/common/build_candidate_query';
import type { OpenProposalConversationIdsReader } from '../../services/watches/hunt/common/build_candidate_query';
import { withAlertZeroEnabled } from '../with_alertzero_enabled';
import type { RouteDependencies } from '../register_routes';
import { isTechnologyGateEnabled } from './lib/is_technology_gate_enabled';

export { CANDIDATES_URL };

type ProposalsService = ReturnType<ProposalsPluginStart['getProposalsService']>;

/**
 * Every open proposal in the space, paged to exhaustion. This set is the gate
 * that keeps a report from being re-hunted while an action on it is still
 * pending or running, so a single capped page would fail open: any open
 * proposal past it would be invisible and the report would be re-hunted while
 * containment is still parked.
 *
 * `list` pages with `from`/`size` and exposes no `search_after`, so it cannot
 * read past Elasticsearch's result window. Past that ceiling the set cannot be
 * completed, and this throws rather than hand back a partial gate.
 */
const readAllOpenProposalConversationIds = async (
  proposalsService: ProposalsService,
  space: string,
  request: KibanaRequest
): Promise<Set<string>> => {
  const conversationIds = new Set<string>();
  for (const status of OPEN_PROPOSAL_STATUSES) {
    let from = 0;
    for (;;) {
      if (from > MAX_PROPOSALS_PAGE_OFFSET) {
        throw new Error(
          `Cannot enumerate ${status} proposals in space "${space}": more than ` +
            `${MAX_PROPOSALS_PAGE_OFFSET + MAX_PROPOSALS_PAGE_SIZE} exist and this list cannot ` +
            `page past Elasticsearch's result window.`
        );
      }
      const page = await proposalsService.list(
        {
          status,
          excludeSuperseded: true,
          // Only a pending proposal can expire out of the gate. `excludeExpired`
          // filters on `expiresAt > now` whatever the status, and an executing
          // proposal keeps the deadline it was approved under — the proposals
          // service inherits it deliberately, since the deadline is the analyst's
          // and not the attempt's. Applying it to `executing` would therefore drop
          // an action that is still running the moment its original decision
          // deadline passed, and the gate would let the report be hunted again
          // while containment is in flight.
          excludeExpired: status === 'pending',
          size: MAX_PROPOSALS_PAGE_SIZE,
          from,
        },
        space,
        request
      );
      for (const proposal of page.proposals) {
        conversationIds.add(proposal.conversationId);
      }
      from += page.proposals.length;
      if (page.proposals.length === 0 || from >= page.total) {
        break;
      }
    }
  }
  return conversationIds;
};

/** Returns the candidate report ids the next hunt fan-out will process. */
export const registerCandidatesRoute = ({
  router,
  logger,
  getSpaceId,
  getHuntServices,
}: RouteDependencies): void => {
  router.versioned
    .post({
      path: CANDIDATES_URL,
      access: INTERNAL_API_ACCESS,
      security: {
        authz: {
          requiredPrivileges: [ALERTZERO_API_PRIVILEGE_READ],
        },
      },
      summary: 'Get candidate report ids for the next hunt run',
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v1,
        validate: {
          request: {
            body: buildRouteValidationWithZod(CandidatesRequestBody),
          },
        },
      },
      withAlertZeroEnabled(async (context, request, response) => {
        try {
          const spaceId = getSpaceId(request);
          // Internal user: `.kibana-threat-reports` is a plugin-owned hidden index and
          // Kibana feature privileges grant no Elasticsearch privileges on it, so
          // asCurrentUser fails for every non-superuser. Access is gated by the route
          // authz above and narrowed by the explicit space filter in the query.
          const core = await context.core;
          const esClient = core.elasticsearch.client.asInternalUser;
          const { report_ids, limit, lookback_days } = request.body;
          // A failed read keeps existing skips out of the sweep rather than reopening them.
          const technologyGateEnabled = await isTechnologyGateEnabled(
            core.uiSettings.client,
            logger,
            true
          );

          const trigger =
            report_ids && report_ids.length > 0 ? ('manual' as const) : ('scheduled' as const);

          const proposalsService = getHuntServices().getProposalsService();
          const readOpenProposalConversationIds: OpenProposalConversationIdsReader = (space) =>
            readAllOpenProposalConversationIds(proposalsService, space, request);

          const body: CandidatesResponse = await buildCandidateQuery(
            esClient,
            logger,
            {
              trigger,
              report_ids: report_ids ?? undefined,
              spaceId,
              limit,
              lookbackDays: lookback_days,
              technologyGateEnabled,
            },
            readOpenProposalConversationIds
          );

          return response.ok({ body });
        } catch (err) {
          logger.error(`candidates route failed: ${(err as Error).message}`);
          return response.customError({
            statusCode: 500,
            body: { message: 'Failed to build candidate query' },
          });
        }
      })
    );
};
