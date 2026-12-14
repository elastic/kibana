/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClientContract, SavedObjectsFindResult } from '@kbn/core/server';
import { escapeQuotes } from '@kbn/es-query';

import {
  getAllowedOutputTypesForIntegration,
  getAllowedOutputTypesForMonitoring,
  getAllowedOutputTypesForPackagePolicy,
} from '../../../common/services/output_helpers';

import type {
  AgentPolicySOAttributes,
  AgentPolicy,
  OutputSOAttributes,
  PackagePolicy,
} from '../../types';
import {
  LICENCE_FOR_PER_POLICY_OUTPUT,
  AGENTLESS_MANAGED_BULK_OUTPUT_IDS,
  PACKAGE_POLICY_SAVED_OBJECT_TYPE,
  OUTPUT_SAVED_OBJECT_TYPE,
  outputType,
} from '../../../common/constants';
import { policyHasFleetServer, policyHasSyntheticsIntegration } from '../../../common/services';
import { appContextService } from '..';
import { outputService } from '../output';
import { agentPolicyService, getAgentPolicySavedObjectType } from '../agent_policy';
import { packagePolicyService } from '../package_policy';
import { auditLoggingService } from '../audit_logging';
import { createSoFindIterable } from '../utils/create_so_find_iterable';
import { OutputInvalidError, OutputLicenceError, OutputNotFoundError } from '../../errors';

/**
 * Get the data output for a given agent policy
 * @param soClient
 * @param agentPolicy
 * @returns
 */
export async function getDataOutputForAgentPolicy(
  soClient: SavedObjectsClientContract,
  agentPolicy: Partial<AgentPolicySOAttributes>
) {
  const dataOutputId = agentPolicy.data_output_id || (await outputService.getDefaultDataOutputId());

  if (!dataOutputId) {
    throw new OutputNotFoundError('No default data output found.');
  }

  return outputService.get(dataOutputId);
}

export async function getMonitoringOutputForAgentPolicy(
  soClient: SavedObjectsClientContract,
  agentPolicy: Partial<AgentPolicySOAttributes>
) {
  const monitoringOutputId =
    agentPolicy.monitoring_output_id || (await outputService.getDefaultMonitoringOutputId());

  if (!monitoringOutputId) {
    throw new OutputNotFoundError('No default monitoring output found.');
  }

  return outputService.get(monitoringOutputId);
}

/**
 * Validate outputs are valid for a policy using the current kibana licence or throw.
 * @returns
 * @param soClient
 * @param newData
 * @param existingData
 * @param allowedOutputTypeForPolicy
 */
export async function validateOutputForPolicy(
  soClient: SavedObjectsClientContract,
  newData: Partial<AgentPolicySOAttributes>,
  existingData: Partial<AgentPolicySOAttributes> = {},
  allowedOutputTypeForPolicy: string[]
) {
  const data = { ...existingData, ...newData };

  if (!data.supports_agentless) {
    const managedBulkOutputId = [data.data_output_id, data.monitoring_output_id].find(
      (outputId) => outputId && AGENTLESS_MANAGED_BULK_OUTPUT_IDS.has(outputId)
    );
    if (managedBulkOutputId) {
      throw new OutputInvalidError(
        `Output "${managedBulkOutputId}" can only be used with an agentless agent policy.`
      );
    }
  }

  if (
    Object.keys(existingData).length !== 0 &&
    newData.data_output_id === existingData.data_output_id &&
    newData.monitoring_output_id === existingData.monitoring_output_id
  ) {
    return;
  }

  const dataOutput = await getDataOutputForAgentPolicy(soClient, data).catch((err) => {
    if (err instanceof OutputNotFoundError) {
      return;
    }
    throw err;
  });
  if (dataOutput && !allowedOutputTypeForPolicy.includes(dataOutput.type)) {
    throw new OutputInvalidError(
      `Output of type "${dataOutput.type}" is not usable with policy "${data.name}".`
    );
  }

  const monitoringOutput = await getMonitoringOutputForAgentPolicy(soClient, data).catch((err) => {
    if (err instanceof OutputNotFoundError) return undefined;
    // Dangling monitoring_output_id (deleted output) — don't block policy editing.
    if (err?.output?.statusCode === 404 || err?.statusCode === 404) return undefined;
    throw err;
  });
  if (monitoringOutput && !getAllowedOutputTypesForMonitoring().includes(monitoringOutput.type)) {
    throw new OutputInvalidError(
      `Output of type "${monitoringOutput.type}" is not usable as the monitoring output for policy "${data.name}". Clear the monitoring output override to use the default.`
    );
  }

  if (!data.data_output_id && !data.monitoring_output_id) {
    return;
  }

  // Do not validate licence output for managed and preconfigured policy
  if (data.is_managed && data.is_preconfigured) {
    return;
  }
  // Validate output when the policy has fleet server
  if (policyHasFleetServer(data as AgentPolicy)) return;

  // Validate output when the policy has synthetics integration
  if (policyHasSyntheticsIntegration(data as AgentPolicy)) return;

  const hasLicence = appContextService
    .getSecurityLicense()
    .hasAtLeast(LICENCE_FOR_PER_POLICY_OUTPUT);

  if (!hasLicence) {
    throw new OutputLicenceError(
      `Invalid licence to set per policy output, you need ${LICENCE_FOR_PER_POLICY_OUTPUT} licence`
    );
  }
}

export async function validateAgentPolicyOutputForIntegration(
  soClient: SavedObjectsClientContract,
  agentPolicy: AgentPolicy,
  packagePolicy: Pick<PackagePolicy, 'supports_agentless'> & {
    inputs?: Array<{ type: string; enabled: boolean }>;
  },
  packageName: string,
  isNewPackagePolicy: boolean = true
) {
  const allowedOutputTypeForIntegration = getAllowedOutputTypesForIntegration(packageName);
  const allowedOutputTypeForPackagePolicy = getAllowedOutputTypesForPackagePolicy(packagePolicy);
  const allowedOutputTypeForPolicy = allowedOutputTypeForIntegration.filter((type) =>
    allowedOutputTypeForPackagePolicy.includes(type)
  );

  const dataOutput = await getDataOutputForAgentPolicy(soClient, agentPolicy).catch((err) => {
    if (err instanceof OutputNotFoundError) {
      return;
    }
    throw err;
  });
  if (!dataOutput) {
    return;
  }
  if (!allowedOutputTypeForPolicy.includes(dataOutput.type)) {
    if (isNewPackagePolicy) {
      throw new OutputInvalidError(
        `Integration "${packageName}" cannot be added to agent policy "${agentPolicy.name}" because it uses output type "${dataOutput.type}".`
      );
    } else {
      throw new OutputInvalidError(
        `Agent policy "${agentPolicy.name}" uses output type "${dataOutput.type}" which cannot be used for integration "${packageName}".`
      );
    }
  }
}

/**
 * Return true if any package policy of the given package, in any space, sends its data to a remote Elasticsearch output.
 */
export async function isPackageUsingRemoteElasticsearchOutput(
  packageName: string
): Promise<boolean> {
  const soClient = appContextService.getInternalUserSOClientWithoutSpaceExtension();

  // Raw find to avoid decrypting outputs; policies may reference an output by its SO id or `output_id`.
  // Every page is read: an output left out would read as not remote and strip the remote sources.
  const outputPages: AsyncIterable<Array<SavedObjectsFindResult<OutputSOAttributes>>> =
    createSoFindIterable<OutputSOAttributes>({
      soClient,
      findRequest: {
        type: OUTPUT_SAVED_OBJECT_TYPE,
        sortField: 'created_at',
        fields: ['output_id', 'type'],
      },
      resultsMapper: ({ saved_objects: savedObjects }) => savedObjects,
    });
  const outputIds = new Set<string>();
  const remoteOutputIds = new Set<string>();
  for await (const outputs of outputPages) {
    for (const { id, attributes } of outputs) {
      auditLoggingService.writeCustomSoAuditLog({
        action: 'find',
        id,
        savedObjectType: OUTPUT_SAVED_OBJECT_TYPE,
      });
      const refIds = attributes.output_id ? [id, attributes.output_id] : [id];
      for (const refId of refIds) {
        outputIds.add(refId);
        if (attributes.type === outputType.RemoteElasticsearch) {
          remoteOutputIds.add(refId);
        }
      }
    }
  }
  if (remoteOutputIds.size === 0) {
    return false;
  }

  // Agent policies of the package policies that inherit their data output from the agent policy
  const inheritingAgentPolicyIds = new Set<string>();
  for await (const packagePolicies of await packagePolicyService.fetchAllItems(soClient, {
    kuery: `${PACKAGE_POLICY_SAVED_OBJECT_TYPE}.package.name:"${escapeQuotes(packageName)}"`,
    fields: ['output_id', 'policy_ids'],
    spaceIds: ['*'],
  })) {
    for (const { output_id: outputId, policy_ids: policyIds } of packagePolicies) {
      if (outputId && remoteOutputIds.has(outputId)) {
        return true;
      }
      // A missing override output falls back to the agent policy data output
      if (!outputId || !outputIds.has(outputId)) {
        for (const agentPolicyId of policyIds ?? []) {
          inheritingAgentPolicyIds.add(agentPolicyId);
        }
      }
    }
  }

  if (inheritingAgentPolicyIds.size === 0) {
    return false;
  }

  const defaultDataOutputId = await outputService.getDefaultDataOutputId();
  // Unlike the package policy one, the agent policy iterator does not map a kuery to the legacy type
  const agentPolicySavedObjectType = await getAgentPolicySavedObjectType();
  let kuery = `${agentPolicySavedObjectType}.data_output_id:(${[...remoteOutputIds]
    .map((id) => `"${escapeQuotes(id)}"`)
    .join(' or ')})`;
  if (defaultDataOutputId && remoteOutputIds.has(defaultDataOutputId)) {
    kuery += ` or (not ${agentPolicySavedObjectType}.data_output_id:*)`;
  }
  for await (const agentPolicies of await agentPolicyService.fetchAllAgentPolicies(soClient, {
    kuery,
    fields: ['data_output_id'],
    spaceId: '*',
  })) {
    for (const { id, data_output_id: dataOutputId } of agentPolicies) {
      const effectiveDataOutputId = dataOutputId || defaultDataOutputId;
      if (
        inheritingAgentPolicyIds.has(id) &&
        !!effectiveDataOutputId &&
        remoteOutputIds.has(effectiveDataOutputId)
      ) {
        return true;
      }
    }
  }

  return false;
}
