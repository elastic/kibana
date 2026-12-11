/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import expect from '@kbn/expect';

import type { FtrProviderContext } from '../../api_integration/ftr_provider_context';
import { setupTestUsers, testUsers } from './test_users';

// Regression tests for the sub-feature privilege narrowing: some Fleet routes write a Fleet type as
// an internal side effect of an action on a *different* type. After narrowing, those writes must go
// through the internal saved-objects client, or they 403 for a caller that holds only the
// sub-feature the route requires. These failures are not visible through the raw /api/saved_objects
// matrix (that is `saved_objects_privileges.ts`): they only surface by driving the real Fleet route
// with a single-sub-feature user, which is what these tests do.
export default function (providerContext: FtrProviderContext) {
  const { getService } = providerContext;
  const supertest = getService('supertest');
  const supertestWithoutAuth = getService('supertestWithoutAuth');
  const esArchiver = getService('esArchiver');
  const es = getService('es');
  const fleetAndAgents = getService('fleetAndAgents');
  const kibanaServer = getService('kibanaServer');

  describe('sub-feature privilege side effects', () => {
    before(async () => {
      await esArchiver.load('x-pack/platform/test/fixtures/es_archives/fleet/empty_fleet_server');
      await fleetAndAgents.setup();
      await setupTestUsers(getService('security'));
    });

    after(async () => {
      await esArchiver.unload('x-pack/platform/test/fixtures/es_archives/fleet/empty_fleet_server');
    });

    describe('copying an agent policy with a shared integration policy (Agent policies: All)', () => {
      // Linking the shared integration policy to the copy goes through packagePolicyService.bulkUpdate,
      // which always removes the assets of older package versions that no policy uses any more. That
      // delete targets epm-packages-assets, a type Agent policies: All does not own, so it must run on
      // an internal client. Before the fix the copy answered 403 after the new agent policy had
      // already been created.
      //
      // The user must hold Agent policies: All but NOT Integrations: All, otherwise it could delete
      // the assets itself and the test would pass without the fix.
      const user = testUsers.fleet_agent_policies_all_only;

      // A new custom integration always starts at this version.
      const CUSTOM_INTEGRATION_INITIAL_VERSION = '1.0.0';
      // Underscores, not hyphens: on this branch a package key is split on the first hyphen, so a
      // hyphenated name makes the version unparseable.
      const integrationName = `privileges_copy_${uuidv4().slice(0, 8)}`;
      const leftoverAssetId = `leftover-asset-${uuidv4()}`;
      let basePolicyId: string;
      let otherPolicyId: string;
      let packagePolicyId: string;
      let copiedPolicyId: string | undefined;

      const assetExists = async () =>
        es.exists({ index: '.kibana_ingest', id: `epm-packages-assets:${leftoverAssetId}` });

      before(async () => {
        await supertest
          .post('/api/fleet/epm/custom_integrations')
          .set('kbn-xsrf', 'xxxx')
          .send({
            integrationName,
            force: true,
            datasets: [{ type: 'logs', name: integrationName }],
          })
          .expect(200);

        const createPolicy = async (name: string) => {
          const { body } = await supertest
            .post('/api/fleet/agent_policies')
            .set('kbn-xsrf', 'xxxx')
            .send({ name: `${name}-${uuidv4()}`, namespace: 'default' })
            .expect(200);
          return body.item.id as string;
        };
        basePolicyId = await createPolicy('copy-base');
        otherPolicyId = await createPolicy('copy-other');

        // Shared: attached to more than one agent policy, so the copy links it instead of cloning it.
        const { body: packagePolicyRes } = await supertest
          .post('/api/fleet/package_policies')
          .set('kbn-xsrf', 'xxxx')
          .send({
            name: `shared-package-policy-${uuidv4()}`,
            namespace: 'default',
            policy_ids: [basePolicyId, otherPolicyId],
            enabled: true,
            inputs: [],
            package: {
              name: integrationName,
              title: integrationName,
              version: CUSTOM_INTEGRATION_INITIAL_VERSION,
            },
          })
          .expect(200);
        packagePolicyId = packagePolicyRes.item.id;

        // Leftover assets of an older version that no policy uses: what the cleanup deletes.
        await kibanaServer.savedObjects.create({
          type: 'epm-packages-assets',
          id: leftoverAssetId,
          overwrite: true,
          attributes: {
            package_name: integrationName,
            package_version: '0.0.1',
            install_source: 'custom',
            asset_path: `${integrationName}-0.0.1/docs/README.md`,
            media_type: 'text/markdown',
            data_utf8: '# leftover',
          },
        });
      });

      after(async () => {
        const del = (path: string, body: object) =>
          supertest
            .post(path)
            .set('kbn-xsrf', 'xxxx')
            .send(body)
            .catch(() => {});
        await del('/api/fleet/package_policies/delete', {
          packagePolicyIds: [packagePolicyId],
          force: true,
        });
        for (const agentPolicyId of [copiedPolicyId, basePolicyId, otherPolicyId]) {
          if (agentPolicyId) {
            await del('/api/fleet/agent_policies/delete', { agentPolicyId });
          }
        }
        await supertest
          .delete(
            `/api/fleet/epm/packages/${integrationName}/${CUSTOM_INTEGRATION_INITIAL_VERSION}`
          )
          .set('kbn-xsrf', 'xxxx')
          .send({ force: true })
          .catch(() => {});
        await kibanaServer.savedObjects
          .delete({ type: 'epm-packages-assets', id: leftoverAssetId })
          .catch(() => {});
      });

      it('lets an Agent policies: All user copy it and removes the old assets', async () => {
        expect(await assetExists()).to.be(true);

        const { body } = await supertestWithoutAuth
          .post(`/api/fleet/agent_policies/${basePolicyId}/copy`)
          .set('kbn-xsrf', 'xxxx')
          .auth(user.username, user.password)
          .send({ name: `copy-of-base-${uuidv4()}` })
          .expect(200);
        copiedPolicyId = body.item.id;

        // The real assertion: the cleanup ran. Before the fix the delete was denied and the copy
        // answered 403 with the new agent policy already created.
        expect(await assetExists()).to.be(false);
      });
    });
  });
}
