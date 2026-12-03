/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  IKibanaResponse,
  KibanaRequest,
  KibanaResponseFactory,
  Logger,
} from '@kbn/core/server';
import type { ProposalsPluginStart } from '@kbn/proposals-plugin/server';
import { ALERTZERO_PROPOSAL_ORIGIN } from '../../../common/proposals/origin';
import { InvalidStartedAfterError } from '../../services/watches/invalid_started_after_error';
import { isForbidden } from '../../trails/readers/error_status';
import type { TrailDeps } from '../../trails/resolve_trail';
import type { TrailSummaryDeps } from '../../trails/trail_summary';
import { huntEsClient } from '../hunt/hunt_es_client';
import type { RouteDependencies } from '../register_routes';

type ProposalsService = ReturnType<ProposalsPluginStart['getProposalsService']>;

/** What a route needs to answer 503: the message names the missing dependency. */
export type TrailRouteDepsResult<Deps> = { ok: true; deps: Deps } | { ok: false; message: string };

export type ListTrailsDeps = Pick<
  TrailDeps,
  'management' | 'esClient' | 'spaceId' | 'request' | 'logger'
>;

const WORKFLOWS_UNAVAILABLE_MESSAGE = 'Workflows management is unavailable';
const PROPOSALS_UNAVAILABLE_MESSAGE = 'Proposals is unavailable';

const unavailable = (message: string): { ok: false; message: string } => ({ ok: false, message });

/**
 * The proposals service, or undefined when the optional proposals plugin is not available: the
 * hunt services throw while it is missing.
 */
const readProposalsService = ({
  getHuntServices,
  logger,
}: Pick<RouteDependencies, 'getHuntServices' | 'logger'>): ProposalsService | undefined => {
  try {
    return getHuntServices().getProposalsService();
  } catch (error) {
    logger.warn(`Trails: the proposals service is unavailable: ${error}`);
    return undefined;
  }
};

/** Dependencies of the trail list: workflow executions and the caller's own Elasticsearch client. */
export const buildListTrailsDeps = (
  routeDeps: RouteDependencies,
  request: KibanaRequest
): TrailRouteDepsResult<ListTrailsDeps> => {
  const { getWorkflowsManagement, getClusterClient, getSpaceId, logger } = routeDeps;
  const management = getWorkflowsManagement();
  if (!management) return unavailable(WORKFLOWS_UNAVAILABLE_MESSAGE);

  return {
    ok: true,
    deps: {
      management,
      esClient: huntEsClient({ getClusterClient, request }),
      spaceId: getSpaceId(request),
      request,
      logger,
    },
  };
};

/**
 * Dependencies of the summary: the alert tag counts and a counter of the pending AlertZero
 * proposals awaiting a decision (not superseded, not past their deadline).
 */
export const buildTrailSummaryDeps = (
  routeDeps: RouteDependencies,
  request: KibanaRequest
): TrailRouteDepsResult<TrailSummaryDeps> => {
  const { getClusterClient, getSpaceId } = routeDeps;
  const proposalsService = readProposalsService(routeDeps);
  if (!proposalsService) return unavailable(PROPOSALS_UNAVAILABLE_MESSAGE);

  const spaceId = getSpaceId(request);
  return {
    ok: true,
    deps: {
      esClient: huntEsClient({ getClusterClient, request }),
      spaceId,
      countPendingProposals: async () => {
        const { total } = await proposalsService.list(
          {
            status: 'pending',
            origin: ALERTZERO_PROPOSAL_ORIGIN,
            size: 1,
            from: 0,
            excludeSuperseded: true,
            excludeExpired: true,
          },
          spaceId,
          request
        );
        return total;
      },
    },
  };
};

/** Dependencies of one trail: everything the batch and alert resolvers read, scoped to the caller. */
export const buildTrailDeps = async (
  routeDeps: RouteDependencies,
  request: KibanaRequest
): Promise<TrailRouteDepsResult<TrailDeps>> => {
  const { getWorkflowsManagement, getClusterClient, getAgentBuilderConversations, getSpaceId } =
    routeDeps;
  const management = getWorkflowsManagement();
  if (!management) return unavailable(WORKFLOWS_UNAVAILABLE_MESSAGE);
  const proposalsService = readProposalsService(routeDeps);
  if (!proposalsService) return unavailable(PROPOSALS_UNAVAILABLE_MESSAGE);

  const conversations = await getAgentBuilderConversations().getScopedClient({ request });

  return {
    ok: true,
    deps: {
      management,
      esClient: huntEsClient({ getClusterClient, request }),
      conversations,
      getLatestRevisions: (rootIds, spaceId) =>
        proposalsService.getLatestRevisions(rootIds, spaceId),
      spaceId: getSpaceId(request),
      request,
      logger: routeDeps.logger,
    },
  };
};

/**
 * Maps an error a trail service rethrew to a response: bad caller input is 400, a forbidden read
 * is 403, and anything else is logged and answered as a 500 that does not carry the error text.
 */
export const respondToTrailError = ({
  error,
  response,
  logger,
  failureMessage,
}: {
  error: unknown;
  response: KibanaResponseFactory;
  logger: Logger;
  failureMessage: string;
}): IKibanaResponse => {
  if (error instanceof InvalidStartedAfterError) {
    return response.badRequest({ body: { message: error.message } });
  }
  if (isForbidden(error)) {
    logger.warn(`${failureMessage}: forbidden: ${error}`);
    return response.customError({ statusCode: 403, body: { message: 'Forbidden' } });
  }
  logger.error(
    `${failureMessage}: ${error instanceof Error ? (error.stack ?? error.message) : error}`
  );
  return response.customError({ statusCode: 500, body: { message: failureMessage } });
};

/** A 503 naming the dependency the deployment lacks. */
export const respondUnavailable = (
  response: KibanaResponseFactory,
  message: string
): IKibanaResponse => response.customError({ statusCode: 503, body: { message } });
