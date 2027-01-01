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
import { cleanFleetIndices, createFleetAgent, createTestSpace } from './helpers';
import { setupTestUsers, testUsers } from '../test_users';

export default function (providerContext: FtrProviderContext) {
  const { getService } = providerContext;
  const supertest = getService('supertest');
  const supertestWithoutAuth = getService('supertestWithoutAuth');
  const esClient = getService('es');
  const kibanaServer = getService('kibanaServer');
  const spaces = getService('spaces');
  let TEST_SPACE_1: string;

  const NGINX_PACKAGE_VERSION = '2.3.2';

  describe('package install', function () {
    skipIfNoDockerRegistry(providerContext);
    const apiClient = new SpaceTestApiClient(supertest);

    before(async () => {
      TEST_SPACE_1 = spaces.getDefaultTestSpace();
      await kibanaServer.savedObjects.cleanStandardList();
      await kibanaServer.savedObjects.cleanStandardList({
        space: TEST_SPACE_1,
      });
      await cleanFleetIndices(esClient);
      await createTestSpace(providerContext, TEST_SPACE_1);
      await setupTestUsers(getService('security'), true);
    });

    after(async () => {
      await kibanaServer.savedObjects.cleanStandardList();
      await kibanaServer.savedObjects.cleanStandardList({
        space: TEST_SPACE_1,
      });
      await cleanFleetIndices(esClient);
    });

    describe('kibana_assets', () => {
      describe('with package installed in default space', () => {
        before(async () => {
          await kibanaServer.savedObjects.cleanStandardList();
          await kibanaServer.savedObjects.cleanStandardList({
            space: TEST_SPACE_1,
          });
          await cleanFleetIndices(esClient);
          await apiClient.installPackage({
            pkgName: 'nginx',
            pkgVersion: NGINX_PACKAGE_VERSION,
            force: true, // To avoid package verification
          });
        });

        after(async () => {
          await kibanaServer.savedObjects.cleanStandardList();
          await kibanaServer.savedObjects.cleanStandardList({
            space: TEST_SPACE_1,
          });
          await cleanFleetIndices(esClient);
        });

        it('should not allow to install kibana assets for a non installed package', async () => {
          let err: Error | undefined;
          try {
            await apiClient.installPackageKibanaAssets({ pkgName: 'test', pkgVersion: '1.0.0' });
          } catch (_err) {
            err = _err;
          }
          expect(err).to.be.an(Error);
          expect(err?.message).to.match(/404 "Not Found"/);
        });

        it('should not allow to install kibana assets for a non installed package version', async () => {
          let err: Error | undefined;
          try {
            await apiClient.installPackageKibanaAssets({ pkgName: 'nginx', pkgVersion: '1.19.0' });
          } catch (_err) {
            err = _err;
          }
          expect(err).to.be.an(Error);
          expect(err?.message).to.match(/404 "Not Found"/);
        });

        it('should allow to install kibana assets in default space', async () => {
          await apiClient.installPackageKibanaAssets({
            pkgName: 'nginx',
            pkgVersion: NGINX_PACKAGE_VERSION,
          });

          const res = await apiClient.getPackage({
            pkgName: 'nginx',
            pkgVersion: NGINX_PACKAGE_VERSION,
          });
          if (!('installationInfo' in res.item)) {
            throw new Error('not installed');
          }

          expect(res.item.installationInfo?.installed_kibana_space_id).eql('default');
          expect(res.item.installationInfo?.additional_spaces_installed_kibana).eql(undefined);
        });

        it('should allow to install kibana assets in another space', async () => {
          await apiClient.installPackageKibanaAssets(
            { pkgName: 'nginx', pkgVersion: NGINX_PACKAGE_VERSION },
            TEST_SPACE_1
          );

          const res = await apiClient.getPackage({
            pkgName: 'nginx',
            pkgVersion: NGINX_PACKAGE_VERSION,
          });
          if (!('installationInfo' in res.item)) {
            throw new Error('not installed');
          }

          expect(res.item.installationInfo?.installed_kibana_space_id).eql('default');
          expect(
            Object.keys(res.item.installationInfo?.additional_spaces_installed_kibana ?? {})
          ).eql([TEST_SPACE_1]);

          const overviewDashboard = res.item.installationInfo!.additional_spaces_installed_kibana?.[
            TEST_SPACE_1
          ]!.find((asset) => asset.originId === 'nginx-55a9e6e0-a29e-11e7-928f-5dbe6f6f5519');
          expect(overviewDashboard).not.eql(undefined);

          const accessAndErrorLogsDashboard =
            res.item.installationInfo!.additional_spaces_installed_kibana?.[TEST_SPACE_1]!.find(
              (asset) => asset.originId === 'nginx-046212a0-a2a1-11e7-928f-5dbe6f6f5519'
            );
          expect(accessAndErrorLogsDashboard).not.eql(undefined);
          // Assert that markdown link to dashboard have been updated

          const overviewDashboardSO = await kibanaServer.savedObjects.get({
            space: TEST_SPACE_1,
            type: 'dashboard',
            id: overviewDashboard!.id,
          });

          expect(overviewDashboardSO.attributes.panelsJSON).not.to.contain(
            accessAndErrorLogsDashboard!.originId
          );
          expect(overviewDashboardSO.attributes.panelsJSON).to.contain(
            accessAndErrorLogsDashboard!.id
          );
        });

        it('should not allow to delete kibana assets from default space', async () => {
          let err: Error | undefined;
          try {
            await apiClient.deletePackageKibanaAssets({
              pkgName: 'nginx',
              pkgVersion: NGINX_PACKAGE_VERSION,
            });
          } catch (_err) {
            err = _err;
          }
          expect(err).to.be.an(Error);
          expect(err?.message).to.match(/400 "Bad Request"/);
        });

        it('should allow to delete kibana assets from test space', async () => {
          await apiClient.deletePackageKibanaAssets(
            { pkgName: 'nginx', pkgVersion: NGINX_PACKAGE_VERSION },
            TEST_SPACE_1
          );

          const res = await apiClient.getPackage({
            pkgName: 'nginx',
            pkgVersion: NGINX_PACKAGE_VERSION,
          });
          if (!('installationInfo' in res.item)) {
            throw new Error('not installed');
          }
          expect(
            Object.keys(res.item.installationInfo?.additional_spaces_installed_kibana ?? {})
          ).eql([]);
        });

        it('should allow to install kibana in another space from the default space', async () => {
          await apiClient.installPackageKibanaAssets({
            pkgName: 'nginx',
            pkgVersion: NGINX_PACKAGE_VERSION,
            spaceIds: [TEST_SPACE_1],
          });

          const res = await apiClient.getPackage({
            pkgName: 'nginx',
            pkgVersion: NGINX_PACKAGE_VERSION,
          });
          if (!('installationInfo' in res.item)) {
            throw new Error('not installed');
          }

          expect(res.item.installationInfo?.installed_kibana_space_id).eql('default');
          expect(
            Object.keys(res.item.installationInfo?.additional_spaces_installed_kibana ?? {})
          ).eql([TEST_SPACE_1]);
        });
      });

      describe('with package installed in test space', () => {
        before(async () => {
          await kibanaServer.savedObjects.cleanStandardList();
          await kibanaServer.savedObjects.cleanStandardList({
            space: TEST_SPACE_1,
          });
          await cleanFleetIndices(esClient);
          await apiClient.installPackage(
            {
              pkgName: 'nginx',
              pkgVersion: NGINX_PACKAGE_VERSION,
              force: true, // To avoid package verification
            },
            TEST_SPACE_1
          );
        });

        after(async () => {
          await kibanaServer.savedObjects.cleanStandardList();
          await kibanaServer.savedObjects.cleanStandardList({
            space: TEST_SPACE_1,
          });
          await cleanFleetIndices(esClient);
        });

        it('should not allow to install kibana assets for a non installed package', async () => {
          let err: Error | undefined;
          try {
            await apiClient.installPackageKibanaAssets({ pkgName: 'test', pkgVersion: '1.0.0' });
          } catch (_err) {
            err = _err;
          }
          expect(err).to.be.an(Error);
          expect(err?.message).to.match(/404 "Not Found"/);
        });

        it('should not allow to install kibana assets for a non installed package version', async () => {
          let err: Error | undefined;
          try {
            await apiClient.installPackageKibanaAssets({ pkgName: 'nginx', pkgVersion: '1.19.0' });
          } catch (_err) {
            err = _err;
          }
          expect(err).to.be.an(Error);
          expect(err?.message).to.match(/404 "Not Found"/);
        });

        it('should allow to install kibana assets in test space', async () => {
          await apiClient.installPackageKibanaAssets(
            { pkgName: 'nginx', pkgVersion: NGINX_PACKAGE_VERSION },
            TEST_SPACE_1
          );

          const res = await apiClient.getPackage({
            pkgName: 'nginx',
            pkgVersion: NGINX_PACKAGE_VERSION,
          });
          if (!('installationInfo' in res.item)) {
            throw new Error('not installed');
          }

          expect(res.item.installationInfo?.installed_kibana_space_id).eql(TEST_SPACE_1);
          expect(res.item.installationInfo?.additional_spaces_installed_kibana).eql(undefined);
        });

        it('should allow to install kibana assets in default space', async () => {
          await apiClient.installPackageKibanaAssets({
            pkgName: 'nginx',
            pkgVersion: NGINX_PACKAGE_VERSION,
          });

          const res = await apiClient.getPackage({
            pkgName: 'nginx',
            pkgVersion: NGINX_PACKAGE_VERSION,
          });
          if (!('installationInfo' in res.item)) {
            throw new Error('not installed');
          }

          expect(res.item.installationInfo?.installed_kibana_space_id).eql(TEST_SPACE_1);
          expect(
            Object.keys(res.item.installationInfo?.additional_spaces_installed_kibana ?? {})
          ).eql(['default']);

          const dashboard =
            res.item.installationInfo!.additional_spaces_installed_kibana?.default!.find(
              (asset) => asset.originId === 'nginx-046212a0-a2a1-11e7-928f-5dbe6f6f5519'
            );
          expect(dashboard).not.eql(undefined);
        });
      });
    });

    describe('uninstall', () => {
      beforeEach(async () => {
        await apiClient.installPackage({
          pkgName: 'nginx',
          pkgVersion: NGINX_PACKAGE_VERSION,
          force: true, // To avoid package verification
        });
        const agentPolicyRes = await apiClient.createAgentPolicy();

        await apiClient.createPackagePolicy(undefined, {
          policy_ids: [agentPolicyRes.item.id],
          name: `test-nginx-${Date.now()}`,
          description: 'test',
          package: {
            name: 'nginx',
            version: NGINX_PACKAGE_VERSION,
          },
          inputs: {},
        });

        await createFleetAgent(esClient, agentPolicyRes.item.id);
      });

      it('should not allow to delete a package with active agents in the same space', async () => {
        let err: Error | undefined;
        try {
          await apiClient.uninstallPackage({
            pkgName: 'nginx',
            pkgVersion: NGINX_PACKAGE_VERSION,
            force: true, // To avoid package verification
          });
        } catch (_err) {
          err = _err;
        }
        expect(err).to.be.an(Error);
        expect(err?.message).to.match(/400 "Bad Request"/);
      });
      it('should not allow to delete a package with active agents in a different space', async () => {
        let err: Error | undefined;
        try {
          await apiClient.uninstallPackage(
            {
              pkgName: 'nginx',
              pkgVersion: NGINX_PACKAGE_VERSION,
              force: true, // To avoid package verification
            },
            TEST_SPACE_1
          );
        } catch (_err) {
          err = _err;
        }
        expect(err).to.be.an(Error);
        expect(err?.message).to.match(/400 "Bad Request"/);
      });
    });

    describe('uninstall authz', () => {
      const defaultSpaceOnlyApiClient = new SpaceTestApiClient(supertestWithoutAuth, {
        username: testUsers.fleet_all_int_all_default_space_only.username,
        password: testUsers.fleet_all_int_all_default_space_only.password,
      });
      const allSpacesApiClient = new SpaceTestApiClient(supertestWithoutAuth, {
        username: testUsers.fleet_all_int_all.username,
        password: testUsers.fleet_all_int_all.password,
      });

      beforeEach(async () => {
        await kibanaServer.savedObjects.cleanStandardList();
        await kibanaServer.savedObjects.cleanStandardList({ space: TEST_SPACE_1 });
        await cleanFleetIndices(esClient);

        // Install nginx in default space using superuser
        await apiClient.installPackage({
          pkgName: 'nginx',
          pkgVersion: NGINX_PACKAGE_VERSION,
          force: true,
        });
      });

      afterEach(async () => {
        // Clean up after each test
        try {
          await apiClient.uninstallPackage({
            pkgName: 'nginx',
            pkgVersion: NGINX_PACKAGE_VERSION,
            force: true,
          });
        } catch (_err) {
          // Ignore cleanup errors
        }
      });

      it('should return 403 when user lacks privileges in spaces where package policies exist', async () => {
        // Create an agent policy + package policy in TEST_SPACE_1 using superuser
        const agentPolicyRes = await apiClient.createAgentPolicy(TEST_SPACE_1);
        const packagePolicyRes = await apiClient.createPackagePolicy(TEST_SPACE_1, {
          policy_ids: [agentPolicyRes.item.id],
          name: `test-nginx-authz-${Date.now()}`,
          description: 'test',
          package: {
            name: 'nginx',
            version: NGINX_PACKAGE_VERSION,
          },
          inputs: {},
        });
        const packagePolicyId = packagePolicyRes.item.id;

        // The default-space-only user tries to uninstall from default space — should be rejected
        // because there are package policies in TEST_SPACE_1 which the user cannot access
        let err: Error | undefined;
        try {
          await defaultSpaceOnlyApiClient.uninstallPackage({
            pkgName: 'nginx',
            pkgVersion: NGINX_PACKAGE_VERSION,
          });
        } catch (_err) {
          err = _err;
        }
        expect(err).to.be.an(Error);
        expect(err?.message).to.match(/403 "Forbidden"/);

        // Package must still be installed after the rejected call
        const installedPkg = await apiClient.getPackage({
          pkgName: 'nginx',
          pkgVersion: NGINX_PACKAGE_VERSION,
        });
        expect(installedPkg.item.status).to.eql('installed');

        // The TEST_SPACE_1 package policy must not have been deleted
        const survivingPolicy = await apiClient.getPackagePolicy(packagePolicyId, TEST_SPACE_1);
        expect(survivingPolicy.item.id).to.eql(packagePolicyId);
      });

      it('should allow uninstall when user has privileges in all affected spaces and no agents', async () => {
        // No package policies in any space — all-spaces user should be able to uninstall
        let err: Error | undefined;
        try {
          await allSpacesApiClient.uninstallPackage({
            pkgName: 'nginx',
            pkgVersion: NGINX_PACKAGE_VERSION,
          });
        } catch (_err) {
          err = _err;
        }
        expect(err).to.be(undefined);
      });

      it('should return 403 on bulk uninstall when user lacks privileges in spaces where package policies exist', async () => {
        // Create a package policy in TEST_SPACE_1
        const agentPolicyRes = await apiClient.createAgentPolicy(TEST_SPACE_1);
        await apiClient.createPackagePolicy(TEST_SPACE_1, {
          policy_ids: [agentPolicyRes.item.id],
          name: `test-nginx-bulk-authz-${Date.now()}`,
          description: 'test',
          package: {
            name: 'nginx',
            version: NGINX_PACKAGE_VERSION,
          },
          inputs: {},
        });

        // The default-space-only user tries bulk uninstall — should be rejected
        const res = await supertestWithoutAuth
          .post(`/api/fleet/epm/packages/_bulk_uninstall`)
          .auth(
            testUsers.fleet_all_int_all_default_space_only.username,
            testUsers.fleet_all_int_all_default_space_only.password
          )
          .set('kbn-xsrf', 'xxxx')
          .send({ packages: [{ name: 'nginx', version: NGINX_PACKAGE_VERSION }] });

        expect(res.status).to.eql(403);

        // Package must still be installed
        const installedPkg = await apiClient.getPackage({
          pkgName: 'nginx',
          pkgVersion: NGINX_PACKAGE_VERSION,
        });
        expect(installedPkg.item.status).to.eql('installed');
      });
    });

    describe('columnar index mode authorization', () => {
      const pkg = { pkgName: 'nginx', pkgVersion: NGINX_PACKAGE_VERSION };
      const readSharedState = async () => {
        const { item } = await apiClient.getPackage(pkg, TEST_SPACE_1);
        if (!('installationInfo' in item) || !item.installationInfo) {
          throw new Error('Expected nginx to be installed');
        }
        const { index_templates: templates } = await esClient.indices.getIndexTemplate({
          name: 'logs-nginx.access',
        });
        return { choice: item.installationInfo.logsdb_columnar_enabled, templates };
      };

      before(async () => {
        await apiClient.postEnableSpaceAwareness();
        await apiClient.installPackage({ ...pkg, force: true });
      });

      after(async () => {
        await apiClient.uninstallPackage({ ...pkg, force: true });
      });

      for (const path of [
        '/api/fleet/epm/packages/nginx',
        `/api/fleet/epm/packages/nginx/${NGINX_PACKAGE_VERSION}`,
      ]) {
        it(`requires both privileges across spaces for PUT ${path}`, async () => {
          // Turning off is valid even for an older package without a readiness declaration.
          const update = ({ username, password }: (typeof testUsers)[string]) =>
            supertestWithoutAuth
              .put(path)
              .auth(username, password)
              .set('kbn-xsrf', 'xxxx')
              .send({ logsdb_columnar: false });

          const beforeUpdate = await readSharedState();
          for (const user of [
            testUsers.fleet_agent_policies_read_int_read,
            testUsers.fleet_all_int_read,
            testUsers.integr_all_only,
            testUsers.fleet_all_int_all_default_space_only,
          ]) {
            await update(user).expect(403);
          }
          expect(await readSharedState()).to.eql(beforeUpdate);
          await update(testUsers.fleet_all_int_all).expect(200);
        });
      }
    });

    describe('multispace upgrade correctness', () => {
      describe('with package installed in default space and kibana assets installed in an additional space', () => {
        before(async () => {
          await kibanaServer.savedObjects.cleanStandardList();
          await kibanaServer.savedObjects.cleanStandardList({ space: TEST_SPACE_1 });
          await cleanFleetIndices(esClient);
          await apiClient.installPackage({
            pkgName: 'nginx',
            pkgVersion: NGINX_PACKAGE_VERSION,
            force: true,
          });
          await apiClient.installPackageKibanaAssets(
            { pkgName: 'nginx', pkgVersion: NGINX_PACKAGE_VERSION },
            TEST_SPACE_1
          );
        });

        after(async () => {
          await kibanaServer.savedObjects.cleanStandardList();
          await kibanaServer.savedObjects.cleanStandardList({ space: TEST_SPACE_1 });
          await cleanFleetIndices(esClient);
        });

        it('should preserve additional_spaces_installed_kibana refs after reinstall from primary space', async () => {
          await apiClient.installPackage({
            pkgName: 'nginx',
            pkgVersion: NGINX_PACKAGE_VERSION,
            force: true,
          });

          const res = await apiClient.getPackage({
            pkgName: 'nginx',
            pkgVersion: NGINX_PACKAGE_VERSION,
          });
          if (!('installationInfo' in res.item)) {
            throw new Error('package not installed');
          }

          expect(res.item.installationInfo?.installed_kibana_space_id).eql('default');

          const additionalSpaceKeys = Object.keys(
            res.item.installationInfo?.additional_spaces_installed_kibana ?? {}
          );
          expect(additionalSpaceKeys).to.contain(TEST_SPACE_1);
          expect(additionalSpaceKeys).not.to.contain('default');

          const dashboard = res.item.installationInfo!.additional_spaces_installed_kibana?.[
            TEST_SPACE_1
          ]?.find((asset) => asset.originId === 'nginx-046212a0-a2a1-11e7-928f-5dbe6f6f5519');
          expect(dashboard).not.eql(undefined);
        });
      });

      describe('with package installed in default space', () => {
        before(async () => {
          await kibanaServer.savedObjects.cleanStandardList();
          await kibanaServer.savedObjects.cleanStandardList({ space: TEST_SPACE_1 });
          await cleanFleetIndices(esClient);
          await apiClient.installPackage({
            pkgName: 'nginx',
            pkgVersion: NGINX_PACKAGE_VERSION,
            force: true,
          });
        });

        after(async () => {
          await kibanaServer.savedObjects.cleanStandardList();
          await kibanaServer.savedObjects.cleanStandardList({ space: TEST_SPACE_1 });
          await cleanFleetIndices(esClient);
        });

        it('should route refs to additional_spaces_installed_kibana when installing from a non-primary space', async () => {
          await apiClient.installPackage(
            {
              pkgName: 'nginx',
              pkgVersion: NGINX_PACKAGE_VERSION,
              force: true,
            },
            TEST_SPACE_1
          );

          const res = await apiClient.getPackage({
            pkgName: 'nginx',
            pkgVersion: NGINX_PACKAGE_VERSION,
          });
          if (!('installationInfo' in res.item)) {
            throw new Error('package not installed');
          }

          expect(res.item.installationInfo?.installed_kibana_space_id).eql('default');

          const primaryDashboard = res.item.installationInfo!.installed_kibana.find(
            (asset) =>
              asset.id === 'nginx-046212a0-a2a1-11e7-928f-5dbe6f6f5519' &&
              asset.type === 'dashboard'
          );
          expect(primaryDashboard).not.eql(undefined);

          const additionalSpaceKeys = Object.keys(
            res.item.installationInfo?.additional_spaces_installed_kibana ?? {}
          );
          expect(additionalSpaceKeys).to.contain(TEST_SPACE_1);
        });
      });

      describe('with package installed in a non-default space', () => {
        before(async () => {
          await kibanaServer.savedObjects.cleanStandardList();
          await kibanaServer.savedObjects.cleanStandardList({ space: TEST_SPACE_1 });
          await cleanFleetIndices(esClient);
          await apiClient.installPackage(
            {
              pkgName: 'nginx',
              pkgVersion: NGINX_PACKAGE_VERSION,
              force: true,
            },
            TEST_SPACE_1
          );
        });

        after(async () => {
          await kibanaServer.savedObjects.cleanStandardList();
          await kibanaServer.savedObjects.cleanStandardList({ space: TEST_SPACE_1 });
          await cleanFleetIndices(esClient);
        });

        it('should route refs to additional_spaces_installed_kibana when reinstalling from a non-primary space', async () => {
          await apiClient.installPackage({
            pkgName: 'nginx',
            pkgVersion: NGINX_PACKAGE_VERSION,
            force: true,
          });

          const res = await apiClient.getPackage({
            pkgName: 'nginx',
            pkgVersion: NGINX_PACKAGE_VERSION,
          });
          if (!('installationInfo' in res.item)) {
            throw new Error('package not installed');
          }

          expect(res.item.installationInfo?.installed_kibana_space_id).eql(TEST_SPACE_1);

          const additionalSpaceKeys = Object.keys(
            res.item.installationInfo?.additional_spaces_installed_kibana ?? {}
          );
          expect(additionalSpaceKeys).to.contain('default');
          expect(additionalSpaceKeys).not.to.contain(TEST_SPACE_1);

          const dashboard =
            res.item.installationInfo!.additional_spaces_installed_kibana?.default?.find(
              (asset) => asset.originId === 'nginx-046212a0-a2a1-11e7-928f-5dbe6f6f5519'
            );
          expect(dashboard).not.eql(undefined);
        });
      });
    });
  });
}
