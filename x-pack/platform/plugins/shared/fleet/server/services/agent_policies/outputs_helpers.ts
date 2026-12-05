/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClientContract } from '@kbn/core/server';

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
  PackagePolicySOAttributes,
} from '../../types';
import {
  LICENCE_FOR_PER_POLICY_OUTPUT,
  AGENTLESS_MANAGED_BULK_OUTPUT_IDS,
  OUTPUT_SAVED_OBJECT_TYPE,
  SO_SEARCH_LIMIT,
  outputType,
} from '../../../common/constants';
import { policyHasFleetServer, policyHasSyntheticsIntegration } from '../../../common/services';
import { appContextService } from '..';
import { outputService } from '../output';
import { getAgentPolicySavedObjectType } from '../agent_policy';
import { buildCurrentRevisionFilter, getPackagePolicySavedObjectType } from '../package_policy';
import { escapeSearchQueryPhrase } from '../saved_object';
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

  // Id-only lookup without decryption; preconfigured outputs expose `output_id` as their public id
  const remoteOutputIds = new Set<string>();
  const outputFinder = soClient.createPointInTimeFinder<OutputSOAttributes>({
    type: OUTPUT_SAVED_OBJECT_TYPE,
    filter: `${OUTPUT_SAVED_OBJECT_TYPE}.attributes.type:${outputType.RemoteElasticsearch}`,
    fields: ['output_id'],
    perPage: SO_SEARCH_LIMIT,
  });
  try {
    for await (const { saved_objects: outputs } of outputFinder.find()) {
      for (const { id, attributes } of outputs) {
        remoteOutputIds.add(attributes.output_id ?? id);
      }
    }
  } finally {
    await outputFinder.close();
  }
  if (remoteOutputIds.size === 0) {
    return false;
  }

  // Agent policies of the package policies that inherit their data output from the agent policy
  const inheritingAgentPolicyIds = new Set<string>();
  const packagePolicySOType = await getPackagePolicySavedObjectType();
  const packagePolicyFinder = soClient.createPointInTimeFinder<PackagePolicySOAttributes>({
    type: packagePolicySOType,
    filter: buildCurrentRevisionFilter(
      packagePolicySOType,
      `${packagePolicySOType}.attributes.package.name:${escapeSearchQueryPhrase(packageName)}`
    ),
    fields: ['output_id', 'policy_ids'],
    perPage: SO_SEARCH_LIMIT,
    namespaces: ['*'],
  });
  try {
    for await (const { saved_objects: packagePolicies } of packagePolicyFinder.find()) {
      for (const { attributes } of packagePolicies) {
        if (attributes.output_id) {
          if (remoteOutputIds.has(attributes.output_id)) {
            return true;
          }
        } else {
          for (const agentPolicyId of attributes.policy_ids ?? []) {
            inheritingAgentPolicyIds.add(agentPolicyId);
          }
        }
      }
    }
  } finally {
    await packagePolicyFinder.close();
  }

  if (inheritingAgentPolicyIds.size === 0) {
    return false;
  }

  const defaultDataOutputId = await outputService.getDefaultDataOutputId();
  const isDefaultDataOutputRemote =
    !!defaultDataOutputId && remoteOutputIds.has(defaultDataOutputId);
  const agentPolicySOType = await getAgentPolicySavedObjectType();
  // Unless the default data output is remote, only agent policies with an explicit remote data output qualify
  const filter = isDefaultDataOutputRemote
    ? undefined
    : `${agentPolicySOType}.attributes.data_output_id:(${[...remoteOutputIds]
        .map(escapeSearchQueryPhrase)
        .join(' or ')})`;
  const agentPolicyFinder = soClient.createPointInTimeFinder<AgentPolicySOAttributes>({
    type: agentPolicySOType,
    filter,
    fields: ['data_output_id'],
    perPage: SO_SEARCH_LIMIT,
    namespaces: ['*'],
  });
  try {
    for await (const { saved_objects: agentPolicies } of agentPolicyFinder.find()) {
      for (const { id, attributes } of agentPolicies) {
        const dataOutputId = attributes.data_output_id || defaultDataOutputId;
        if (
          inheritingAgentPolicyIds.has(id) &&
          !!dataOutputId &&
          remoteOutputIds.has(dataOutputId)
        ) {
          return true;
        }
      }
    }
  } finally {
    await agentPolicyFinder.close();
  }

  return false;
}
