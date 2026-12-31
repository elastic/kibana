/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import pMap from 'p-map';

import { agentPolicyService, appContextService, packagePolicyService } from '../../services';
import { packagePolicyHasOtelInputs } from '../../../common/services';
import { MAX_CONCURRENT_AGENT_POLICIES_OPERATIONS } from '../../constants';
import { throwIfAborted } from '../utils';

/**
 * Agent policies with OpenTelemetry collector inputs get version-specific policies, as their
 * collector config depends on the agent version. `has_agent_version_conditions` is only computed
 * when a package policy of the agent policy changes, so this sets it on the agent policies that were
 * last updated before OpenTelemetry collector inputs counted. Bumping the revision recomputes it.
 *
 * Agent policies that already have the flag are skipped, so later runs only read package policies.
 */
export async function runBackfillOtelAgentVersionConditions({
  signal,
  logger,
}: {
  signal: AbortSignal;
  logger: Logger;
}): Promise<void> {
  const soClient = appContextService.getInternalUserSOClientWithoutSpaceExtension();
  const esClient = appContextService.getInternalUserESClient();

  const agentPolicyIds = new Set<string>();
  for await (const packagePolicies of await packagePolicyService.fetchAllItems(soClient, {
    fields: ['policy_ids', 'inputs'],
    spaceIds: ['*'],
  })) {
    throwIfAborted(signal);
    for (const { inputs, policy_ids: policyIds } of packagePolicies) {
      if (packagePolicyHasOtelInputs(inputs)) {
        policyIds.forEach((policyId) => agentPolicyIds.add(policyId));
      }
    }
  }
  if (agentPolicyIds.size === 0) {
    return;
  }

  const agentPolicies = await agentPolicyService.getByIds(
    soClient,
    [...agentPolicyIds].map((id) => ({ id, spaceId: '*' })),
    { fields: ['has_agent_version_conditions', 'space_ids'], ignoreMissing: true }
  );
  const agentPoliciesToUpdate = agentPolicies.filter(
    ({ has_agent_version_conditions: hasAgentVersionConditions }) => !hasAgentVersionConditions
  );
  if (agentPoliciesToUpdate.length === 0) {
    return;
  }

  logger.info(
    `Setting has_agent_version_conditions on ${agentPoliciesToUpdate.length} agent policies with OpenTelemetry collector inputs`
  );
  await pMap(
    agentPoliciesToUpdate,
    async ({ id, space_ids: spaceIds }) => {
      throwIfAborted(signal);
      try {
        await agentPolicyService.bumpRevision(
          appContextService.getInternalUserSOClientForSpaceId(spaceIds?.[0]),
          esClient,
          id,
          { asyncDeploy: true }
        );
      } catch (error) {
        logger.error(`Failed to set has_agent_version_conditions on agent policy ${id}`, {
          error,
        });
      }
    },
    { concurrency: MAX_CONCURRENT_AGENT_POLICIES_OPERATIONS }
  );
}
