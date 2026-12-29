/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import type { ElasticsearchClient, SavedObjectsClientContract } from '@kbn/core/server';

import type { Agent } from '../../types';
import {
  AgentlessAgentRestrictionError,
  FleetError,
  HostedAgentPolicyRestrictionRelatedError,
} from '../../errors';
import { appContextService } from '../app_context';
import { SO_SEARCH_LIMIT } from '../../constants';
import { getAgentUninstallIneligibleReason } from '../../../common/services';
import type { AgentUninstallIneligibleReason } from '../../../common/services';

import { ActionRunner } from './action_runner';
import { createAgentAction, createErrorActionResults } from './actions';
import { getCancelledActions } from './action_status';
import { BulkActionTaskType } from './bulk_action_types';
import { getAgentPolicyRestrictions, isAgentlessAgent, isHostedAgent } from './hosted_agent';

// A deferred batch is only published while at least this long is left before its start time.
const MIN_REMAINING_GRACE_MS = 10 * 60 * 1000;

const INELIGIBLE_REASON_MESSAGES: Record<AgentUninstallIneligibleReason, string> = {
  not_supported: 'does not support the uninstall action',
  unprivileged: 'is unprivileged and cannot be uninstalled remotely',
  not_unenrolled: 'must be unenrolled before it can be uninstalled',
};

export const getUninstallIneligibleMessage = (
  agentId: string,
  reason: AgentUninstallIneligibleReason
): string => `Agent ${agentId} ${INELIGIBLE_REASON_MESSAGES[reason]}.`;

export class UninstallActionRunner extends ActionRunner {
  protected async processAgents(agents: Agent[]): Promise<{ actionId: string }> {
    return await uninstallBatch(this.esClient, this.soClient, agents, {
      ...this.actionParams,
      startTime: this.actionParams.startTime,
      expiration: this.actionParams.expiration,
      isAsyncRun: true,
    });
  }

  protected getTaskType() {
    return BulkActionTaskType.UNINSTALL_RETRY;
  }

  protected getActionType() {
    return 'UNINSTALL';
  }
}

export async function uninstallBatch(
  esClient: ElasticsearchClient,
  soClient: SavedObjectsClientContract,
  givenAgents: Agent[],
  options: {
    startTime: string;
    expiration: string;
    actionId?: string;
    /** When the action was requested: only cancels made after it can apply to it. */
    createdAt?: string;
    total?: number;
    spaceId?: string;
    /** Set by the async runner: batches run after the request, so they re-check cancellation and fail on lost results. */
    isAsyncRun?: boolean;
  }
): Promise<{ actionId: string }> {
  const nowDate = new Date();
  const now = nowDate.toISOString();
  const actionId = options.actionId ?? uuidv4();

  // The cancel only covers the documents written before it, so a batch run after the action was
  // cancelled must not publish more UNINSTALL documents.
  const isCancelled = async (): Promise<boolean> => {
    const cancelledActions = await getCancelledActions(esClient, { since: options.createdAt });
    if (cancelledActions.some((cancelled) => cancelled.actionId === actionId)) {
      return true;
    }
    // A full page may have left this action's cancel out. Acting on that guess could uninstall
    // agents the operator cancelled, so fail the batch and let it be retried.
    if (cancelledActions.length >= SO_SEARCH_LIMIT) {
      throw new FleetError(
        `Could not tell whether uninstall action ${actionId} was cancelled: too many cancel actions to read`
      );
    }
    return false;
  };

  if (options.isAsyncRun && (await isCancelled())) {
    appContextService
      .getLogger()
      .info(`Not publishing uninstall action ${actionId}: it was cancelled`);
    return { actionId };
  }

  // The start time is fixed when the request is made, but a deferred batch may only run later.
  // Publishing one that leaves too little time to cancel it would uninstall agents the operator
  // could not stop, and moving its times would give one action several different deadlines. The
  // batch's agents are skipped with an error instead, so every document keeps the original times.
  const isTooLate =
    options.isAsyncRun === true &&
    new Date(options.startTime).getTime() < nowDate.getTime() + MIN_REMAINING_GRACE_MS;
  const total = options.total ?? givenAgents.length;

  const spaceId = options.spaceId;
  const namespaces = spaceId ? [spaceId] : [];
  const internalSoClient = appContextService.getInternalUserSOClientForSpaceId(spaceId);

  const restrictions = await getAgentPolicyRestrictions(internalSoClient, givenAgents);

  const errors: Record<Agent['id'], Error> = {};
  const eligibleAgents: Agent[] = [];

  for (const agent of givenAgents) {
    const ineligibleReason = getAgentUninstallIneligibleReason(agent);
    if (isHostedAgent(restrictions, agent)) {
      errors[agent.id] = new HostedAgentPolicyRestrictionRelatedError(
        `Cannot uninstall agent in hosted agent policy ${agent.policy_id}`
      );
    } else if (isAgentlessAgent(restrictions, agent)) {
      errors[agent.id] = new AgentlessAgentRestrictionError(
        `Cannot uninstall managed agent ${agent.id}`
      );
    } else if (ineligibleReason) {
      errors[agent.id] = new FleetError(getUninstallIneligibleMessage(agent.id, ineligibleReason));
    } else if (isTooLate) {
      errors[agent.id] = new FleetError(
        `Agent ${agent.id} was not scheduled: the uninstall start time is too close or already past. Uninstall it again.`
      );
    } else {
      eligibleAgents.push(agent);
    }
  }

  // Results go first: their ids are reused, so a retried batch rewrites them harmlessly, while the
  // action document gets a new id on every write and a retry after it would publish it twice.
  const refusedAgentIds = await createErrorActionResults(
    esClient,
    actionId,
    errors,
    'agents not eligible for uninstall'
  );
  // The async runner moves its checkpoint past this batch, so a result that did not land would
  // leave the action short of its total for good. Failing sends the batch round again.
  if (options.isAsyncRun && refusedAgentIds.length > 0) {
    throw new FleetError(
      `Could not write the error results of ${refusedAgentIds.length} of ${
        Object.keys(errors).length
      } agents`
    );
  }

  const eligibleAgentIds = eligibleAgents.map((agent) => agent.id);
  await createAgentAction(esClient, internalSoClient, {
    id: actionId,
    agents: eligibleAgentIds,
    created_at: now,
    type: 'UNINSTALL',
    start_time: options.startTime,
    expiration: options.expiration,
    total,
    namespaces,
  });

  // A cancel that landed between the check above and this write only covers the earlier documents,
  // so cancel the one just written too.
  if (options.isAsyncRun && eligibleAgentIds.length > 0 && (await isCancelled())) {
    appContextService
      .getLogger()
      .info(`Uninstall action ${actionId} was cancelled while publishing: cancelling this batch`);
    await createAgentAction(esClient, internalSoClient, {
      id: uuidv4(),
      agents: eligibleAgentIds,
      created_at: new Date().toISOString(),
      type: 'CANCEL',
      data: { target_id: actionId },
      expiration: options.expiration,
      namespaces,
    });
  }

  return { actionId };
}
