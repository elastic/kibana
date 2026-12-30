/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TypeOf } from '@kbn/config-schema';

import type { FleetRequestHandler } from '../../types';
import type { PostResetOnePreconfiguredAgentPoliciesSchema } from '../../types';
import { resetPreconfiguredAgentPolicies } from '../../services/preconfiguration/reset_agent_policies';

// Resetting runs full Fleet setup (package installs, output/policy writes, etc.) — a system
// operation, like the regular Fleet setup route, which also runs it with the internal client. Use
// the internal saved-object client so the route's authorized callers do not need generic
// saved-object write on every Fleet type.
export const resetOnePreconfigurationHandler: FleetRequestHandler<
  TypeOf<typeof PostResetOnePreconfiguredAgentPoliciesSchema.params>,
  undefined,
  undefined
> = async (context, request, response) => {
  const fleetContext = await context.fleet;
  const coreContext = await context.core;
  const soClient = fleetContext.internalSoClient;
  const esClient = coreContext.elasticsearch.client.asInternalUser;

  await resetPreconfiguredAgentPolicies(soClient, esClient, request.params.agentPolicyId);
  return response.ok({});
};

export const resetPreconfigurationHandler: FleetRequestHandler<
  undefined,
  undefined,
  undefined
> = async (context, request, response) => {
  const fleetContext = await context.fleet;
  const coreContext = await context.core;
  const soClient = fleetContext.internalSoClient;
  const esClient = coreContext.elasticsearch.client.asInternalUser;

  await resetPreconfiguredAgentPolicies(soClient, esClient);
  return response.ok({});
};
