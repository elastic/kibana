/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { v4 as uuidv4 } from 'uuid';
import type { SavedObjectsClientContract, ElasticsearchClient } from '@kbn/core/server';

import { intersection } from 'lodash';

import type { Agent, AgentSOAttributes } from '../../types';

import {
  AgentlessAgentRestrictionError,
  FleetError,
  HostedAgentPolicyRestrictionRelatedError,
} from '../../errors';

import { outputType } from '../../../common/constants';

import { invalidateAPIKeys } from '../api_keys';

import { appContextService } from '../app_context';
import { outputService } from '../output';

import { getCurrentNamespace } from '../spaces/get_current_namespace';

import { ActionRunner } from './action_runner';

import { bulkUpdateAgents } from './crud';
import {
  bulkCreateAgentActionResults,
  createAgentAction,
  createErrorActionResults,
  getAgentsWithoutActionResults,
  getUnenrollAgentActions,
} from './actions';
import { getAgentPolicyRestrictions, isAgentlessAgent, isHostedAgent } from './hosted_agent';
import { BulkActionTaskType } from './bulk_action_types';
import { getAgentIdsWithScheduledUninstall } from './action_status';

export class UnenrollActionRunner extends ActionRunner {
  protected async processAgents(agents: Agent[]): Promise<{ actionId: string }> {
    return await unenrollBatch(this.soClient, this.esClient, agents, this.actionParams!);
  }

  protected getTaskType() {
    return BulkActionTaskType.UNENROLL_RETRY;
  }

  protected getActionType() {
    return 'UNENROLL';
  }
}

/**
 * A forced unenroll deactivates the agent without Fleet Server, which is what normally clears the
 * pending-uninstall state, so it has to be cleared here. Agents that are not pending are left alone.
 */
export const getPendingUninstallReset = (
  agent: Pick<Agent, 'uninstall_pending'>
): Pick<AgentSOAttributes, 'uninstall_pending' | 'uninstall_pending_since'> | undefined =>
  agent.uninstall_pending ? { uninstall_pending: false, uninstall_pending_since: null } : undefined;

export const scheduledUninstallMessage = (agentId: string): string =>
  `Agent ${agentId} has an uninstall that may still run. Cancel it and wait for the agent to confirm, or force unenroll it anyway (the `ignoreScheduledUninstall` option, or the checkbox in the force unenroll dialog).`;

export function isAgentUnenrolled(agent: Agent, revoke?: boolean): boolean {
  return Boolean(
    (revoke && agent.unenrolled_at) ||
    (!revoke && (agent.unenrollment_started_at || agent.unenrolled_at))
  );
}

export async function unenrollBatch(
  soClient: SavedObjectsClientContract,
  esClient: ElasticsearchClient,
  givenAgents: Agent[],
  options: {
    force?: boolean;
    revoke?: boolean;
    actionId?: string;
    total?: number;
    spaceId?: string;
    startTime?: string;
    skipActionCreation?: boolean;
    skipAgentlessValidation?: boolean;
    /** Force unenrolls agents even when an uninstall may still run for them. */
    ignoreScheduledUninstall?: boolean;
  }
): Promise<{ actionId: string }> {
  const restrictions = await getAgentPolicyRestrictions(soClient, givenAgents);
  const outgoingErrors: Record<Agent['id'], Error> = {};

  // And which are allowed to unenroll
  const agentsToUpdate = givenAgents.reduce<Agent[]>((agents, agent) => {
    // force skips all the validations: escape hatch, for example to remove orphaned agentless agents
    if (
      !options.skipAgentlessValidation &&
      !options.force &&
      isAgentlessAgent(restrictions, agent)
    ) {
      outgoingErrors[agent.id] = new AgentlessAgentRestrictionError(
        `Cannot unenroll managed agent ${agent.id}`
      );
    } else if (options.force) {
      agents.push(agent);
    } else if (isAgentUnenrolled(agent, options.revoke)) {
      outgoingErrors[agent.id] = new FleetError(`Agent ${agent.id} already unenrolled`);
    } else if (isHostedAgent(restrictions, agent)) {
      outgoingErrors[agent.id] = new HostedAgentPolicyRestrictionRelatedError(
        `Cannot unenroll ${agent.id} from a hosted agent policy ${agent.policy_id}`
      );
    } else {
      agents.push(agent);
    }
    return agents;
  }, []);

  if (
    options.revoke &&
    !options.ignoreScheduledUninstall &&
    !options.startTime &&
    agentsToUpdate.length > 0
  ) {
    const scheduledUninstall = await getAgentIdsWithScheduledUninstall(
      esClient,
      agentsToUpdate.map((agent) => agent.id)
    );
    for (const agent of [...agentsToUpdate]) {
      if (!scheduledUninstall.has(agent.id)) continue;
      outgoingErrors[agent.id] = new FleetError(scheduledUninstallMessage(agent.id));
      agentsToUpdate.splice(agentsToUpdate.indexOf(agent), 1);
    }
  }

  const now = new Date().toISOString();
  const actionId = options.actionId ?? uuidv4();
  const total = options.total ?? givenAgents.length;
  const agentIds = agentsToUpdate.map((agent) => agent.id);
  const spaceId = options.spaceId;
  const namespaces = spaceId ? [spaceId] : [];

  // Scheduled unenrollment: create the action with a future start_time but do not
  // mutate agent state or invalidate API keys yet — the execute phase does that.
  if (options.startTime) {
    await createAgentAction(esClient, soClient, {
      id: actionId,
      agents: agentIds,
      created_at: now,
      start_time: options.startTime,
      type: 'UNENROLL',
      total,
      namespaces,
    });

    await createErrorActionResults(
      esClient,
      actionId,
      outgoingErrors,
      'cannot unenroll from a hosted policy or already unenrolled'
    );

    return { actionId };
  }

  // Update the necessary agents
  await bulkUpdateAgents(
    esClient,
    agentsToUpdate.map((agent) => ({
      agentId: agent.id,
      data: options.revoke
        ? { unenrolled_at: now, active: false, ...getPendingUninstallReset(agent) }
        : { unenrollment_started_at: now },
    })),
    outgoingErrors
  );

  if (options.revoke) {
    // Get all API keys that need to be invalidated
    await invalidateAPIKeysForAgents(agentsToUpdate);

    if (!options.skipActionCreation) {
      await updateActionsForForceUnenroll(esClient, soClient, agentIds, actionId, total);
    } else {
      // The scheduled UNENROLL action doc already exists; write results so the action
      // flips to COMPLETE in the activity flyout instead of staying IN_PROGRESS.
      await bulkCreateAgentActionResults(
        esClient,
        agentIds.map((agentId) => ({ agentId, actionId }))
      );
    }
  } else {
    // Create unenroll action for each agent
    await createAgentAction(esClient, soClient, {
      id: actionId,
      agents: agentIds,
      created_at: now,
      type: 'UNENROLL',
      total,
      namespaces,
    });
  }

  await createErrorActionResults(
    esClient,
    actionId,
    outgoingErrors,
    'cannot unenroll from a hosted policy or already unenrolled'
  );

  return {
    actionId,
  };
}

export async function updateActionsForForceUnenroll(
  esClient: ElasticsearchClient,
  soClient: SavedObjectsClientContract,
  agentIds: string[],
  actionId: string,
  total: number
) {
  // creating an action doc so that force unenroll shows up in activity
  const currentSpaceId = getCurrentNamespace(soClient);
  await createAgentAction(esClient, soClient, {
    id: actionId,
    agents: agentIds,
    created_at: new Date().toISOString(),
    type: 'FORCE_UNENROLL',
    total,
    namespaces: [currentSpaceId],
  });
  await bulkCreateAgentActionResults(
    esClient,
    agentIds.map((agentId) => ({
      agentId,
      actionId,
    }))
  );

  // updating action results for those agents that are there in a pending unenroll action
  const unenrollActions = await getUnenrollAgentActions(esClient);
  for (const action of unenrollActions) {
    const commonAgents = intersection(action.agents, agentIds);
    if (commonAgents.length > 0) {
      // filtering out agents with action results
      const agentsToUpdate = await getAgentsWithoutActionResults(
        esClient,
        [action.action_id!],
        commonAgents
      );
      if (agentsToUpdate.length > 0) {
        await bulkCreateAgentActionResults(
          esClient,
          agentsToUpdate.map((agentId) => ({
            agentId,
            actionId: action.action_id!,
          }))
        );
      }
    }
  }
}

export async function invalidateAPIKeysForAgents(agents: Agent[]) {
  // Identify which output IDs are remote ES so their keys are not sent to the
  // local cluster's invalidation API.
  // Remote output keys are handled by Fleet Server using its own service-account
  // credentials. Kibana cannot do this directly because the service token is
  // stored in Fleet secrets, readable only by Fleet Server.
  const allOutputIds = new Set<string>();
  for (const agent of agents) {
    if (agent.outputs) {
      for (const outputId of Object.keys(agent.outputs)) {
        allOutputIds.add(outputId);
      }
    }
  }

  const remoteOutputIds = new Set<string>();
  await Promise.all(
    [...allOutputIds].map(async (outputId) => {
      try {
        const output = await outputService.get(outputId);
        if (output.type === outputType.RemoteElasticsearch) {
          remoteOutputIds.add(outputId);
        }
      } catch {
        // Output was deleted or not found, do nothing.
      }
    })
  );

  const localKeys: string[] = [];

  for (const agent of agents) {
    if (agent.access_api_key_id) {
      localKeys.push(agent.access_api_key_id);
    }
    if (agent.default_api_key_id) {
      localKeys.push(agent.default_api_key_id);
    }
    if (agent.default_api_key_history) {
      agent.default_api_key_history.forEach((apiKey) => localKeys.push(apiKey.id));
    }
    if (agent.outputs) {
      for (const [outputId, outputEntry] of Object.entries(agent.outputs)) {
        if (remoteOutputIds.has(outputId)) {
          appContextService
            .getLogger()
            .debug(`Skipping local API key invalidation for remote output ${outputId}`);
          continue;
        }
        if (outputEntry.api_key_id) {
          localKeys.push(outputEntry.api_key_id);
        }
        if (outputEntry.to_retire_api_key_ids) {
          outputEntry.to_retire_api_key_ids.forEach((apiKey) => {
            if (apiKey?.id) localKeys.push(apiKey.id);
          });
        }
      }
    }
  }

  if (localKeys.length) {
    await invalidateAPIKeys(localKeys);
  }
}
