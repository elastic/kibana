/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RequestHandler } from '@kbn/core/server';
import type { TypeOf } from '@kbn/config-schema';

import type { PostAgentUnenrollResponse } from '../../../common/types';
import type {
  PostAgentUnenrollRequestSchema,
  PostBulkAgentUnenrollRequestSchema,
} from '../../types';
import * as AgentService from '../../services/agents';

export const postAgentUnenrollHandler: RequestHandler<
  TypeOf<typeof PostAgentUnenrollRequestSchema.params>,
  undefined,
  TypeOf<typeof PostAgentUnenrollRequestSchema.body>
> = async (context, request, response) => {
  const coreContext = await context.core;
  const soClient = coreContext.savedObjects.client;
  const esClient = coreContext.elasticsearch.client.asInternalUser;
  await AgentService.unenrollAgent(soClient, esClient, request.params.agentId, {
    force: request.body?.force,
    revoke: request.body?.revoke,
    ignoreScheduledUninstall: request.body?.ignoreScheduledUninstall,
  });

  const body: PostAgentUnenrollResponse = {};
  return response.ok({ body });
};

export const postBulkAgentsUnenrollHandler: RequestHandler<
  undefined,
  undefined,
  TypeOf<typeof PostBulkAgentUnenrollRequestSchema.body>
> = async (context, request, response) => {
  const coreContext = await context.core;
  const soClient = coreContext.savedObjects.client;
  const esClient = coreContext.elasticsearch.client.asInternalUser;
  const agentOptions = Array.isArray(request.body.agents)
    ? { agentIds: request.body.agents }
    : { kuery: request.body.agents };

  const results = await AgentService.unenrollAgents(soClient, esClient, {
    ...agentOptions,
    revoke: request.body?.revoke,
    force: request.body?.force,
    ignoreScheduledUninstall: request.body?.ignoreScheduledUninstall,
    batchSize: request.body?.batchSize,
    showInactive: request.body?.includeInactive,
    dryRun: request.body?.dryRun,
  });

  if (request.body.dryRun) {
    return response.ok({ body: { count: (results as { count: number }).count } });
  }
  return response.ok({ body: { actionId: (results as { actionId: string }).actionId } });
};
