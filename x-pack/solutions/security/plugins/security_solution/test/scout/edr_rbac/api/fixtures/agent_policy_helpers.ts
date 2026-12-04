/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  API_VERSIONS,
  EPM_API_ROUTES,
  LEGACY_AGENT_POLICY_SAVED_OBJECT_TYPE,
  type GetAgentPoliciesResponse,
} from '@kbn/fleet-plugin/common';
import type { GetInstalledPackagesResponse } from '@kbn/fleet-plugin/common/types';
import type { ApiServicesFixture, KbnClient, ScoutLogger } from '@kbn/scout-security';
import { setupFleetForEndpoint } from '../../../../../common/endpoint/data_loaders/setup_fleet_for_endpoint';

const ENDPOINT_PACKAGE_NAME = 'endpoint';

/** Deletes every agent policy with the given name, including ones a regressed request stored. */
export const deleteAgentPoliciesNamed = async (
  apiServices: ApiServicesFixture,
  name: string
): Promise<void> => {
  const { data } = await apiServices.fleet.agent_policies.get({
    kuery: `${LEGACY_AGENT_POLICY_SAVED_OBJECT_TYPE}.name:"${name}"`,
  });
  for (const { id } of (data as GetAgentPoliciesResponse).items) {
    // The Scout Fleet service returns the HTTP status for a rejected delete instead of throwing.
    const { status } = await apiServices.fleet.agent_policies.delete(id);
    if (status !== 200) {
      throw new Error(`Deleting agent policy "${id}" named "${name}" returned HTTP ${status}`);
    }
  }
};

/**
 * Returns the installed Elastic Defend version, or `undefined` when it is not installed.
 * It reads Fleet's installed-packages list, which does not load registry metadata, so a stale
 * record of a version the registry no longer serves cannot make the lookup throw.
 */
export const getInstalledEndpointPackageVersion = async (
  kbnClient: KbnClient
): Promise<string | undefined> => {
  const { data } = await kbnClient.request<GetInstalledPackagesResponse>({
    path: EPM_API_ROUTES.INSTALLED_LIST_PATTERN,
    method: 'GET',
    headers: { 'Elastic-Api-Version': API_VERSIONS.public.v1 },
    query: { nameQuery: ENDPOINT_PACKAGE_NAME },
  });

  return data.items.find(
    ({ name, status }) => name === ENDPOINT_PACKAGE_NAME && status === 'installed'
  )?.version;
};

/**
 * Returns the installed Elastic Defend version, running the Fleet setup only when it is missing.
 * The setup upgrades the package to a prerelease that teardown does not remove, so an installed
 * version is reused.
 */
export const ensureEndpointPackageVersion = async (
  kbnClient: KbnClient,
  log: ScoutLogger
): Promise<string> => {
  const installed = await getInstalledEndpointPackageVersion(kbnClient);
  if (installed) {
    return installed;
  }
  await setupFleetForEndpoint(kbnClient, log);
  const version = await getInstalledEndpointPackageVersion(kbnClient);
  if (!version) {
    throw new Error('The Elastic Defend package is not installed after the Fleet setup');
  }
  return version;
};
