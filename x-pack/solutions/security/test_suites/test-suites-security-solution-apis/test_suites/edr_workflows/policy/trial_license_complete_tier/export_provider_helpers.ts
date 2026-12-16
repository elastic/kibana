/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { packagePolicyRouteService } from '@kbn/fleet-plugin/common';
import type {
  PackagePolicyConfigRecord,
  UpdatePackagePolicyResponse,
} from '@kbn/fleet-plugin/common';
import type {
  SetExportProviderKeyRequestBody,
  SetExportProviderKeyResponse,
} from '@kbn/security-solution-plugin/common/api/endpoint';
import { EXPORT_PROVIDER_KEY_ROUTE } from '@kbn/security-solution-plugin/common/endpoint/constants';
import { getPolicyDataForUpdate } from '@kbn/security-solution-plugin/common/endpoint/service/policy';
import type {
  ExportProvider,
  PolicyConfig,
  PolicyData,
} from '@kbn/security-solution-plugin/common/endpoint/types';
import { fetchIntegrationPolicy } from '@kbn/security-solution-plugin/scripts/endpoint/common/fleet_services';
import { EXPORT_PROVIDER_KEY_SAVED_OBJECT_TYPE } from '@kbn/security-solution-plugin/server/endpoint/lib/export_provider_keys/constants';
import type { FtrProviderContext } from '../../../../ftr_provider_context_edr_workflows';

export const PROVIDER: ExportProvider = {
  id: 'azure-1',
  type: 'azure_blob',
  account_name: 'acct',
  container: 'dumps',
  service_url: 'https://acct.blob.core.windows.net',
};

/** Syntactically valid (88 base64 characters, padded) storage account key; never a real secret. */
export const KEY = `${'A'.repeat(86)}==`;
export const OTHER_KEY = `${'B'.repeat(86)}==`;

/** Index pattern holding the export provider key saved objects */
export const KEY_OBJECT_INDEX = '.kibana_security_solution*';

/** `os`' first export provider; throws when there is none */
export const getExportProvider = (
  value: PolicyConfig,
  os: 'windows' | 'mac' | 'linux'
): ExportProvider => {
  const [provider] = value[os].response_actions?.export_providers ?? [];

  if (!provider) {
    throw new Error(`Expected an export provider on ${os}`);
  }

  return provider;
};

/** `windows`' `credentials.key_id`; all three OS branches reference the same key object */
export const getKeyId = (value: PolicyConfig): string => {
  const keyId = getExportProvider(value, 'windows').credentials?.key_id;

  if (!keyId) {
    throw new Error('Expected the windows export provider to reference a key');
  }

  return keyId;
};

/** Creates the export provider test helpers for the package policy `getPackagePolicyId` returns. */
export const createExportProviderHelpers = (
  { getService }: Pick<FtrProviderContext, 'getService'>,
  getPackagePolicyId: () => string
) => {
  const kbnClient = getService('kibanaServer');
  const es = getService('es');

  /** The stored Elastic Defend package policy (Fleet returns it as a generic package policy) */
  const fetchStoredPolicy = async (): Promise<PolicyData> =>
    (await fetchIntegrationPolicy(kbnClient, getPackagePolicyId())) as PolicyData;

  /**
   * Sends the stored policy with its config changed by `update` and `otherConfig` added to the
   * input config, through the Fleet API
   */
  const updatePolicyConfig = async (
    update: (policy: PolicyConfig) => PolicyConfig,
    otherConfig: PackagePolicyConfigRecord = {}
  ) => {
    const body = getPolicyDataForUpdate(await fetchStoredPolicy());
    body.inputs[0].config.policy.value = update(body.inputs[0].config.policy.value);
    Object.assign(body.inputs[0].config, otherConfig);

    return kbnClient.request<UpdatePackagePolicyResponse | { message: string }>({
      method: 'PUT',
      path: packagePolicyRouteService.getUpdatePath(getPackagePolicyId()),
      headers: { 'elastic-api-version': '2023-10-31' },
      body,
      ignoreErrors: [400],
    });
  };

  /** The policy's current `version`, required by the key route's optimistic-concurrency check */
  const getStoredVersion = async (): Promise<string> => {
    const { version } = await fetchStoredPolicy();

    if (!version) {
      throw new Error(`Package policy [${getPackagePolicyId()}] has no version`);
    }

    return version;
  };

  /** Calls `PUT EXPORT_PROVIDER_KEY_ROUTE` for `providerId` of the package policy */
  const setProviderKey = (providerId: string, body: SetExportProviderKeyRequestBody) =>
    kbnClient.request<SetExportProviderKeyResponse | { message: string }>({
      method: 'PUT',
      path: EXPORT_PROVIDER_KEY_ROUTE.replace('{package_policy_id}', getPackagePolicyId()).replace(
        '{provider_id}',
        providerId
      ),
      headers: { 'elastic-api-version': '1', 'x-elastic-internal-origin': 'kibana' },
      body,
      ignoreErrors: [400],
    });

  /** Saved-object `_id`s of the key objects the package policy owns */
  const findKeyObjectIdsOfThisPolicy = async (): Promise<string[]> => {
    const { hits } = await es.search({
      index: KEY_OBJECT_INDEX,
      query: {
        bool: {
          filter: [
            { term: { type: EXPORT_PROVIDER_KEY_SAVED_OBJECT_TYPE } },
            {
              term: {
                [`${EXPORT_PROVIDER_KEY_SAVED_OBJECT_TYPE}.package_policy_id`]:
                  getPackagePolicyId(),
              },
            },
          ],
        },
      },
    });

    return hits.hits.flatMap(({ _id }) => (_id ? [_id] : []));
  };

  return {
    fetchStoredPolicy,
    updatePolicyConfig,
    getStoredVersion,
    setProviderKey,
    findKeyObjectIdsOfThisPolicy,
  };
};
