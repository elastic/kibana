/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import { agentPolicyRouteService, packagePolicyRouteService } from '@kbn/fleet-plugin/common';
import type { CopyAgentPolicyResponse, GetPackagePoliciesResponse } from '@kbn/fleet-plugin/common';
import { EXPORT_PROVIDER_KEY_STATUS_ROUTE } from '@kbn/security-solution-plugin/common/endpoint/constants';
import { setExportProviders } from '@kbn/security-solution-plugin/common/endpoint/models/export_providers';
import type {
  ExportProvider,
  ExportProviderKeyStatusResponse,
} from '@kbn/security-solution-plugin/common/endpoint/types';
import { EXPORT_PROVIDER_KEY_SAVED_OBJECT_TYPE } from '@kbn/security-solution-plugin/server/endpoint/lib/export_provider_keys/constants';
import type { PolicyTestResourceInfo } from '@kbn/test-suites-xpack-security-endpoint/services/endpoint_policy';
import type { FtrProviderContext } from '../../../../ftr_provider_context_edr_workflows';
import {
  createExportProviderHelpers,
  getKeyId,
  KEY,
  KEY_OBJECT_INDEX,
  PROVIDER,
} from './export_provider_helpers';

const PROVIDER_WITHOUT_KEY: ExportProvider = { ...PROVIDER, id: 'azure-2', container: 'other' };

export default function (providerContext: FtrProviderContext) {
  const { getService } = providerContext;
  const endpointPolicyTestResources = getService('endpointPolicyTestResources');
  const kbnClient = getService('kibanaServer');
  const es = getService('es');

  // @skipInServerlessMKI: needs the responseActionsEndpointFileExport feature flag, which MKI projects can't enable.
  // Remove the tag when the flag is removed (elastic/security-team#19538).
  describe('@ess @serverless @skipInServerlessMKI Export provider key status', function () {
    let testData: PolicyTestResourceInfo;

    const { updatePolicyConfig, getStoredVersion, setProviderKey } = createExportProviderHelpers(
      providerContext,
      () => testData.packagePolicy.id
    );

    /** Calls `GET EXPORT_PROVIDER_KEY_STATUS_ROUTE` for `packagePolicyId` */
    const getKeyStatus = (packagePolicyId: string) =>
      kbnClient.request<ExportProviderKeyStatusResponse | { message: string }>({
        method: 'GET',
        path: EXPORT_PROVIDER_KEY_STATUS_ROUTE.replace('{package_policy_id}', packagePolicyId),
        headers: { 'elastic-api-version': '1', 'x-elastic-internal-origin': 'kibana' },
        ignoreErrors: [404],
      });

    const getKeyStatusItems = async (packagePolicyId: string) => {
      const { status, data } = await getKeyStatus(packagePolicyId);

      if (status !== 200 || !('items' in data)) {
        throw new Error(`Expected a successful response, got: ${JSON.stringify(data)}`);
      }

      return { items: data.items, rawResponse: JSON.stringify(data) };
    };

    /** Saves `providers` and sets `KEY` on `PROVIDER`; returns its key id */
    const setUpProviderWithKey = async (providers: ExportProvider[]): Promise<string> => {
      const { status } = await updatePolicyConfig((policy) =>
        setExportProviders(policy, providers)
      );
      expect(status).to.be(200);

      const { data } = await setProviderKey(PROVIDER.id, {
        type: 'account_key',
        account_key: KEY,
        package_policy_version: await getStoredVersion(),
      });

      if (!('item' in data)) {
        throw new Error(`Expected a successful response, got: ${JSON.stringify(data)}`);
      }

      return getKeyId(data.item.inputs[0].config.policy.value);
    };

    beforeEach(async () => {
      testData = await endpointPolicyTestResources.createPolicy();
    });

    afterEach(async () => {
      if (testData) {
        await testData.cleanup();
      }
    });

    it('should report stored and missing keys in provider order, without key material', async () => {
      const keyId = await setUpProviderWithKey([PROVIDER, PROVIDER_WITHOUT_KEY]);

      const { items, rawResponse } = await getKeyStatusItems(testData.packagePolicy.id);

      expect(items).to.eql([
        { provider_id: PROVIDER.id, status: 'stored' },
        { provider_id: PROVIDER_WITHOUT_KEY.id, status: 'missing' },
      ]);
      expect(rawResponse).to.not.contain(keyId);
      expect(rawResponse).to.not.contain('account_key');
      expect(rawResponse).to.not.contain(KEY);
    });

    it("should report a copied policy's key as unusable until a key is set on the copy", async () => {
      await setUpProviderWithKey([PROVIDER]);

      const { data: copy } = await kbnClient.request<CopyAgentPolicyResponse>({
        method: 'POST',
        path: agentPolicyRouteService.getCopyPath(testData.agentPolicy.id),
        headers: { 'elastic-api-version': '2023-10-31' },
        body: { name: `export provider key status copy ${Date.now()}` },
      });
      const copyAgentPolicyId = copy.item.id;
      let copyPackagePolicyId: string | undefined;

      try {
        const { data: packagePolicies } = await kbnClient.request<GetPackagePoliciesResponse>({
          method: 'GET',
          path: packagePolicyRouteService.getListPath(),
          headers: { 'elastic-api-version': '2023-10-31' },
          query: { perPage: 1000 },
        });
        copyPackagePolicyId = packagePolicies.items.find(
          ({ policy_ids: policyIds, package: pkg }) =>
            policyIds.includes(copyAgentPolicyId) && pkg?.name === 'endpoint'
        )?.id;

        if (!copyPackagePolicyId) {
          throw new Error(`Expected an Elastic Defend package policy on [${copyAgentPolicyId}]`);
        }

        const copyId = copyPackagePolicyId;
        const { items, rawResponse } = await getKeyStatusItems(copyId);
        expect(items).to.eql([
          { provider_id: PROVIDER.id, status: 'unusable', reason: 'other_policy' },
        ]);
        expect(rawResponse).to.not.contain(testData.packagePolicy.id);

        const copyHelpers = createExportProviderHelpers(providerContext, () => copyId);
        const { status } = await copyHelpers.setProviderKey(PROVIDER.id, {
          type: 'account_key',
          account_key: KEY,
          package_policy_version: await copyHelpers.getStoredVersion(),
        });
        expect(status).to.be(200);

        expect((await getKeyStatusItems(copyId)).items).to.eql([
          { provider_id: PROVIDER.id, status: 'stored' },
        ]);
        expect((await getKeyStatusItems(testData.packagePolicy.id)).items).to.eql([
          { provider_id: PROVIDER.id, status: 'stored' },
        ]);
      } finally {
        if (copyPackagePolicyId) {
          await kbnClient.request({
            method: 'POST',
            path: packagePolicyRouteService.getDeletePath(),
            headers: { 'elastic-api-version': '2023-10-31' },
            body: { packagePolicyIds: [copyPackagePolicyId] },
          });
        }
        await kbnClient.request({
          method: 'POST',
          path: agentPolicyRouteService.getDeletePath(),
          headers: { 'elastic-api-version': '2023-10-31' },
          body: { agentPolicyId: copyAgentPolicyId },
        });
      }
    });

    it('should report a key as unusable when its key object is gone', async () => {
      await setUpProviderWithKey([PROVIDER]);

      await es.deleteByQuery({
        index: KEY_OBJECT_INDEX,
        refresh: true,
        query: {
          bool: {
            filter: [
              { term: { type: EXPORT_PROVIDER_KEY_SAVED_OBJECT_TYPE } },
              {
                term: {
                  [`${EXPORT_PROVIDER_KEY_SAVED_OBJECT_TYPE}.package_policy_id`]:
                    testData.packagePolicy.id,
                },
              },
            ],
          },
        },
      });

      expect((await getKeyStatusItems(testData.packagePolicy.id)).items).to.eql([
        { provider_id: PROVIDER.id, status: 'unusable', reason: 'key_not_found' },
      ]);
    });

    it('should respond 404 for an unknown package policy', async () => {
      const { status, data } = await getKeyStatus('unknown-package-policy-id');

      expect(status).to.be(404);
      expect('message' in data && data.message).to.be(
        'Elastic Defend policy [unknown-package-policy-id] not found'
      );
    });
  });
}
