/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import type { FtrProviderContext } from '../../../api_integration/ftr_provider_context';
import { skipIfNoDockerRegistry } from '../../helpers';
import { SpaceTestApiClient } from './api_helper';
import { cleanFleetIndices, createTestSpace } from './helpers';
import { setupTestUsers, testUsers } from '../test_users';

const PKG_NAME = 'multiple_versions';
const INGEST_INDEX = '.kibana_ingest';

export default function (providerContext: FtrProviderContext) {
  const { getService } = providerContext;
  const supertest = getService('supertest');
  const supertestWithoutAuth = getService('supertestWithoutAuth');
  const esClient = getService('es');
  const kibanaServer = getService('kibanaServer');
  const spaces = getService('spaces');
  let TEST_SPACE_1: string;

  describe('package policy previous revisions', function () {
    skipIfNoDockerRegistry(providerContext);
    const apiClient = new SpaceTestApiClient(supertestWithoutAuth, {
      username: testUsers.fleet_all_int_all.username,
      password: testUsers.fleet_all_int_all.password,
    });

    let agentPolicyId: string;
    let agentPolicyName: string;
    let packagePolicyId: string;

    const getPrevRevisionDoc = async () => {
      const res = await esClient.get<{
        namespaces?: string[];
        'fleet-package-policies': { package: { version: string }; latest_revision: boolean };
      }>(
        { index: INGEST_INDEX, id: `fleet-package-policies:${packagePolicyId}:prev` },
        { ignore: [404] }
      );
      return res.found ? res._source : undefined;
    };

    const expectPrevRevision = async (version: string, namespaces: string[]) => {
      const doc = await getPrevRevisionDoc();
      if (!doc) {
        throw new Error(`Previous revision of ${packagePolicyId} not found`);
      }
      const { namespaces: docNamespaces = [], 'fleet-package-policies': attributes } = doc;
      expect(attributes.package.version).to.eql(version);
      expect(attributes.latest_revision).to.be(false);
      expect([...docNamespaces].sort()).to.eql([...namespaces].sort());
    };

    before(async () => {
      await setupTestUsers(getService('security'), true);
      TEST_SPACE_1 = spaces.getDefaultTestSpace();
      await kibanaServer.savedObjects.cleanStandardList();
      await kibanaServer.savedObjects.cleanStandardList({ space: TEST_SPACE_1 });
      await cleanFleetIndices(esClient);

      await apiClient.postEnableSpaceAwareness();
      await createTestSpace(providerContext, TEST_SPACE_1);
    });

    after(async () => {
      await supertest
        .delete(`/api/fleet/epm/packages/${PKG_NAME}`)
        .set('kbn-xsrf', 'xxxx')
        .send({ force: true });
      await kibanaServer.savedObjects.cleanStandardList();
      await kibanaServer.savedObjects.cleanStandardList({ space: TEST_SPACE_1 });
      await cleanFleetIndices(esClient);
    });

    it('moves the previous revision with the agent policy spaces', async () => {
      await apiClient.installPackage({ pkgName: PKG_NAME, pkgVersion: '0.1.0', force: true });
      const { item: agentPolicy } = await apiClient.createAgentPolicy();
      agentPolicyId = agentPolicy.id;
      agentPolicyName = agentPolicy.name;
      const { item: packagePolicy } = await apiClient.createPackagePolicy(undefined, {
        policy_ids: [agentPolicyId],
        package: { name: PKG_NAME, version: '0.1.0' },
        name: `${PKG_NAME}-prev-revision`,
        description: '',
        namespace: '',
        inputs: {},
      });
      packagePolicyId = packagePolicy.id;

      // Upgrade in the default space: the snapshot of 0.1.0 is created in the default space.
      await apiClient.installPackage({ pkgName: PKG_NAME, pkgVersion: '0.2.0', force: true });
      await apiClient.upgradePackagePolicies(undefined, [packagePolicyId]);

      await expectPrevRevision('0.1.0', ['default']);

      await apiClient.putAgentPolicy(agentPolicyId, {
        name: agentPolicyName,
        namespace: 'default',
        space_ids: ['default', TEST_SPACE_1],
      });

      await expectPrevRevision('0.1.0', ['default', TEST_SPACE_1]);
    });

    it('refreshes the previous revision when upgrading from another space, and fixes its spaces', async () => {
      // Simulate a previous revision left behind in the default space by an older version.
      await esClient.update({
        index: INGEST_INDEX,
        id: `fleet-package-policies:${packagePolicyId}:prev`,
        doc: { namespaces: ['default'] },
        refresh: 'wait_for',
      });

      await apiClient.installPackage({ pkgName: PKG_NAME, pkgVersion: '0.3.0', force: true });
      await apiClient.upgradePackagePolicies(TEST_SPACE_1, [packagePolicyId]);

      await expectPrevRevision('0.2.0', ['default', TEST_SPACE_1]);
    });

    it('deletes the previous revision when deleting the package policy from another space', async () => {
      // Simulate a previous revision left behind in the default space by an older version.
      await esClient.update({
        index: INGEST_INDEX,
        id: `fleet-package-policies:${packagePolicyId}:prev`,
        doc: { namespaces: ['default'] },
        refresh: 'wait_for',
      });

      await apiClient.deletePackagePolicy(packagePolicyId, TEST_SPACE_1);

      expect(await getPrevRevisionDoc()).to.be(undefined);
    });
  });
}
