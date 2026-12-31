/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ConcreteTaskInstance,
  TaskManagerSetupContract,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import { v4 as uuidv4 } from 'uuid';

import pMap from 'p-map';
import { coerce } from 'semver';
import { escapeQuotes } from '@kbn/es-query';

import { appContextService } from '..';
import * as AgentService from '../agents';
import { MAX_CONCURRENT_AGENT_POLICIES_OPERATIONS } from '../../constants';
import { NOT_OPAMP_AGENT_KUERY } from '../../../common/constants';
import { throwIfAborted } from '../../tasks/utils';
import {
  splitVersionSuffixFromPolicyId,
  getSentinelVersionPolicyId,
  buildAgentVersionVariantsKueryFragment,
} from '../../../common/services/version_specific_policies_utils';

import {
  getPatchVariantVersionsForMinors,
  resolveVariantVersion,
} from '../../../common/services/otel_component_versions';

const TASK_TYPE = 'fleet:reassign_agents_to_version_specific_policies';

// Distinct agent versions read for a minor: its patch versions, prereleases included
const MAX_AGENT_VERSIONS_PER_MINOR = 200;

const getMinorVersion = (version: string): string | null => {
  const coerced = coerce(version);
  return coerced ? `${coerced.major}.${coerced.minor}` : null;
};

/**
 * Versions of the agents matching the kuery that are served by the given variant version.
 */
const getAgentVersionsOfVariant = async (
  kuery: string,
  variantVersion: string
): Promise<string[]> => {
  const esClient = appContextService.getInternalUserESClient();
  const soClient = appContextService.getInternalUserSOClientWithoutSpaceExtension();
  const { aggregations } = await AgentService.getAgentsByKuery(esClient, soClient, {
    kuery,
    showInactive: false,
    perPage: 0,
    aggregations: {
      agent_versions: { terms: { field: 'agent.version', size: MAX_AGENT_VERSIONS_PER_MINOR } },
    },
  });
  const agentVersionsAgg = aggregations?.agent_versions as
    | { buckets?: Array<{ key: string }>; sum_other_doc_count?: number }
    | undefined;
  if (agentVersionsAgg?.sum_other_doc_count) {
    // The agents on the versions that were cut off are reassigned by the periodic assignment task
    appContextService
      .getLogger()
      .warn(
        `More than ${MAX_AGENT_VERSIONS_PER_MINOR} distinct agent versions for variant ${variantVersion}, agents of the other versions are not reassigned now`
      );
  }
  const buckets = agentVersionsAgg?.buckets ?? [];
  return buckets
    .map(({ key }) => key)
    .filter((agentVersion) => resolveVariantVersion(agentVersion) === variantVersion);
};

export function registerReassignAgentsToVersionSpecificPoliciesTask(
  taskManagerSetup: TaskManagerSetupContract
) {
  taskManagerSetup.registerTaskDefinitions({
    [TASK_TYPE]: {
      title: 'Fleet reassign agents to version specific policies',
      timeout: '5m',
      maxAttempts: 3,
      createTaskRunner: ({
        taskInstance,
        signal,
      }: {
        taskInstance: ConcreteTaskInstance;
        signal: AbortSignal;
      }) => {
        return {
          async run() {
            const versionSpecificAgentPolicyIds: string[] =
              taskInstance.params.versionSpecificAgentPolicyIds;

            await pMap(
              versionSpecificAgentPolicyIds,
              async (versionedAgentPolicyId) => {
                await reassignAgentsToVersionSpecificPolicies(versionedAgentPolicyId);
                throwIfAborted(signal);
              },
              {
                concurrency: MAX_CONCURRENT_AGENT_POLICIES_OPERATIONS,
              }
            );
          },
        };
      },
    },
  });
}

export async function scheduleReassignAgentsToVersionSpecificPoliciesTask(
  taskManagerStart: TaskManagerStartContract,
  versionSpecificAgentPolicyIds: string[]
) {
  if (versionSpecificAgentPolicyIds.length === 0) {
    return;
  }

  appContextService
    .getLogger()
    .debug(
      `Scheduling reassignment of agents to version specific policies: ${versionSpecificAgentPolicyIds.join(
        ', '
      )}`
    );

  await taskManagerStart.ensureScheduled({
    id: `${TASK_TYPE}:${uuidv4()}`,
    scope: ['fleet'],
    params: { versionSpecificAgentPolicyIds },
    taskType: TASK_TYPE,
    runAt: new Date(Date.now() + 1000),
    state: {},
  });
}

export async function reassignAgentsToVersionSpecificPolicies(versionedAgentPolicyId: string) {
  const esClient = appContextService.getInternalUserESClient();
  const soClient = appContextService.getInternalUserSOClientWithoutSpaceExtension();

  const { baseId: agentPolicyId, version } = splitVersionSuffixFromPolicyId(versionedAgentPolicyId);
  const minorVersion = getMinorVersion(version ?? '');
  if (!version || !minorVersion) {
    return;
  }
  // agents enrolled to parent policy or agents using child policy but upgraded to new version
  const buildKuery = (agentVersionClause: string) =>
    `((policy_id:("${escapeQuotes(agentPolicyId)}" or "${escapeQuotes(
      getSentinelVersionPolicyId(agentPolicyId)
    )}") AND ${agentVersionClause}) OR (${buildAgentVersionVariantsKueryFragment(
      agentPolicyId
    )} AND ${agentVersionClause} AND upgraded_at:*)) AND ${NOT_OPAMP_AGENT_KUERY}`;
  const minorKuery = buildKuery(`agent.version:${minorVersion}.*`);

  let kueryToReassignAgents = minorKuery;
  try {
    // A minor with patch variants is served by several variants: only reassign the agents whose
    // version maps to this one. Matching the whole minor would move agents back and forth between them.
    if (getPatchVariantVersionsForMinors([minorVersion]).length > 0) {
      const agentVersions = await getAgentVersionsOfVariant(minorKuery, version);
      if (agentVersions.length === 0) {
        appContextService
          .getLogger()
          .debug(`No agents to reassign for versioned policy ${versionedAgentPolicyId}`);
        return;
      }
      kueryToReassignAgents = buildKuery(
        `agent.version:(${agentVersions.map((v) => `"${escapeQuotes(v)}"`).join(' or ')})`
      );
    }

    const { total } = await AgentService.getAgentsByKuery(esClient, soClient, {
      kuery: kueryToReassignAgents,
      showInactive: false,
      perPage: 0,
    });
    if (total === 0) {
      appContextService
        .getLogger()
        .debug(`No agents to reassign for versioned policy ${versionedAgentPolicyId}`);
      return;
    }
  } catch (error) {
    appContextService.getLogger().debug(error);
    return;
  }

  await AgentService.reassignAgents(
    soClient,
    esClient,
    {
      kuery: kueryToReassignAgents,
      showInactive: false,
      spaceId: '*',
      _internalCrossSpace: true,
    },
    versionedAgentPolicyId
  );
}
