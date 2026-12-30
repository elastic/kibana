/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';

import { v4 as uuidv4 } from 'uuid';
import type { ElasticsearchClient, SavedObjectsClientContract } from '@kbn/core/server';

import type { Agent } from '../../types';
import {
  AgentlessAgentRestrictionError,
  FleetError,
  HostedAgentPolicyRestrictionRelatedError,
} from '../../errors';
import { appContextService } from '../app_context';
import { retryTransientEsErrors } from '../epm/elasticsearch/retry';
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
  const isCancelled = async ({ assumeIfUnsure = false } = {}): Promise<boolean> => {
    const cancelledActions = await getCancelledActions(esClient, { since: options.createdAt });
    if (cancelledActions.some((cancelled) => cancelled.actionId === actionId)) {
      return true;
    }
    // A full page may have left this action's cancel out. Before publishing, fail the batch so it
    // is retried. After publishing there is nothing left to retry, so the safe answer is that it
    // was cancelled: a batch cancelled by mistake can be scheduled again, one that runs cannot be
    // stopped.
    if (cancelledActions.length >= SO_SEARCH_LIMIT) {
      if (assumeIfUnsure) return true;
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

  const eligibleAgentIds = eligibleAgents.map((agent) => agent.id);
  const batchKey = createHash('sha256')
    .update([...eligibleAgentIds].sort().join(','))
    .digest('hex')
    .slice(0, 16);

  // The action document goes before the results, and with an id fixed by the action and the
  // agents it names. The runner skips agents that already have a result, so results written first
  // could leave a batch with no action document, and no retry would write one. And writing the
  // document twice must not publish the uninstall twice.
  await createAgentAction(
    esClient,
    internalSoClient,
    {
      id: actionId,
      agents: eligibleAgentIds,
      created_at: now,
      type: 'UNINSTALL',
      start_time: options.startTime,
      expiration: options.expiration,
      total,
      namespaces,
    },
    { documentId: `${actionId}-${batchKey}` }
  );

  // A cancel that landed between the check above and this write only covers the earlier documents,
  // so cancel the one just written too. The runner skips agents that already have an action
  // document, so a failure here is not retried by it: the write is retried here instead, and what
  // is left is logged.
  if (options.isAsyncRun && eligibleAgentIds.length > 0) {
    const logger = appContextService.getLogger();
    try {
      await retryTransientEsErrors(
        async () => {
          if (!(await isCancelled({ assumeIfUnsure: true }))) return;
          logger.info(
            `Uninstall action ${actionId} was cancelled while publishing: cancelling this batch`
          );
          await createAgentAction(
            esClient,
            internalSoClient,
            {
              id: uuidv4(),
              agents: eligibleAgentIds,
              created_at: new Date().toISOString(),
              type: 'CANCEL',
              data: { target_id: actionId },
              expiration: options.expiration,
              namespaces,
            },
            { documentId: `${actionId}-${batchKey}-cancel` }
          );
        },
        { logger }
      );
    } catch (error) {
      logger.error(
        `Could not check whether uninstall action ${actionId} was cancelled after publishing a batch of ${eligibleAgentIds.length} agents. If it was cancelled, those agents are still scheduled to uninstall: ${error.message}`
      );
      throw error;
    }
  }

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

  return { actionId };
}
