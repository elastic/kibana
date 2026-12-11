/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { GetOneAgentResponse } from '@kbn/fleet-plugin/common';
import { API_VERSIONS, agentRouteService } from '@kbn/fleet-plugin/common';
import type { KbnClient } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { HOST_METADATA_GET_ROUTE } from '../../../../../common/endpoint/constants';
import type { HostInfo } from '../../../../../common/endpoint/types';

const ASSIGNED_AGENT_POLICY_TIMEOUT_MS = 180_000;
const ASSIGNED_AGENT_POLICY_POLL_INTERVAL_MS = 5_000;

/** The id of the agent policy Fleet has the agent `agentId` assigned to. */
export const getAgentPolicyId = async (kbnClient: KbnClient, agentId: string): Promise<string> => {
  const { data } = await kbnClient.request<GetOneAgentResponse>({
    method: 'GET',
    path: agentRouteService.getInfoPath(agentId),
    headers: { 'elastic-api-version': API_VERSIONS.public.v1 },
    retries: 0,
  });
  const { policy_id: policyId } = data.item;
  if (!policyId) {
    throw new Error(`Fleet agent ${agentId} has no agent policy`);
  }
  return policyId;
};

/** Reassigns the agent `agentId` to `agentPolicyId` through the Fleet API. */
export const reassignAgentPolicy = async (
  kbnClient: KbnClient,
  agentId: string,
  agentPolicyId: string
): Promise<void> => {
  await kbnClient.request({
    method: 'POST',
    path: agentRouteService.getReassignPath(agentId),
    headers: { 'elastic-api-version': API_VERSIONS.public.v1 },
    body: { policy_id: agentPolicyId },
    retries: 0,
  });
};

/**
 * Polls host metadata until `policy_info.agent.applied.id`, the Fleet agent's `policy_id` that the
 * reassign request sets at once, is `agentPolicyId`: Fleet has the assignment, not proof the host applied it.
 */
export const waitForAssignedAgentPolicy = async (
  kbnClient: KbnClient,
  agentId: string,
  agentPolicyId: string
): Promise<void> => {
  await expect
    .poll(
      async () =>
        kbnClient
          .request<HostInfo>({
            method: 'GET',
            path: HOST_METADATA_GET_ROUTE.replace('{id}', agentId),
            headers: { 'Elastic-Api-Version': '2023-10-31' },
            retries: 0,
          })
          .then(({ data }) => ({ agent: data.policy_info?.agent }))
          .catch((error: Error) => ({ error: error.message })),
      {
        message: `Fleet has agent ${agentId} assigned to agent policy ${agentPolicyId}`,
        timeout: ASSIGNED_AGENT_POLICY_TIMEOUT_MS,
        intervals: [ASSIGNED_AGENT_POLICY_POLL_INTERVAL_MS],
      }
    )
    .toMatchObject({ agent: { applied: { id: agentPolicyId } } });
};
