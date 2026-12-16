/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import expect from '@kbn/expect';

import { SCHEDULED_UNENROLL_ACTION_ID_PREFIX } from '@kbn/fleet-plugin/common/constants';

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

    describe('creating a default output (Settings: All)', () => {
      // Creating a non-Elasticsearch default output reassigns the data output of the Fleet Server,
      // Synthetics and agentless policies that have no data_output_id. That reassignment writes agent
      // policies, so it must run on an internal client scoped to each policy's space rather than the
      // caller's request-scoped client (covered directly by the output.ts unit tests).
      //
      // At the HTTP boundary, a Settings: All-only user cannot reach that reassignment at all: under
      // space awareness, setting a global default output first requires Fleet agent policy privileges
      // in every space (assertCanManageDefaultSettings), so the request is denied up front with a
      // clear 403. This documents that boundary — the reassignment is only reachable by a caller who
      // also holds Agent policies: All, which is exactly why the internal-client fix is what keeps the
      // cross-space write working for that caller.
      const user = testUsers.fleet_settings_all_only;

      it('denies a Settings: All-only user setting a global default output (needs agent policy privileges in all spaces)', async () => {
        const { body } = await supertestWithoutAuth
          .post(`/api/fleet/outputs`)
          .set('kbn-xsrf', 'xxxx')
          .auth(user.username, user.password)
          .send({
            name: 'Default logstash (privileges side effect)',
            type: 'logstash',
            hosts: ['test.fr:443'],
            is_default: true,
            is_default_monitoring: false,
            ssl: {
              certificate: 'CERTIFICATE',
              key: 'KEY',
              certificate_authorities: ['CA'],
            },
          })
          .expect(403);

        expect(body.message).to.contain('global defaults apply to every space');
      });
    });

    describe('cancelling a scheduled unenroll (Agents: All)', () => {
      // Cancelling a scheduled UNENROLL clears unenroll_timeout on the affected agent policies. That
      // write targets agent policies — a type an Agents: All user does not own — so it must run on
      // the internal client. Before the fix the write 403s, the error is only logged, and the cancel
      // returns success while the task re-schedules the same agents for unenroll on the next tick.
      //
      // The user must hold Agents: All but NOT Agent policies: All — otherwise it could write the
      // policy through the request-scoped client even before the fix, and the test would pass either
      // way. `fleet_agents_all_only` is that user.
      const user = testUsers.fleet_agents_all_only;

      let policyId: string;
      const agentId = 'agent-privileges-side-effect';

      beforeEach(async () => {
        const { body: policyRes } = await supertest
          .post(`/api/fleet/agent_policies`)
          .set('kbn-xsrf', 'xxxx')
          .send({
            name: `unenroll-timeout-policy-${uuidv4()}`,
            namespace: 'default',
            unenroll_timeout: 300,
          })
          .expect(200);
        policyId = policyRes.item.id;

        // Seed an agent on that policy and a scheduled UNENROLL action targeting it.
        await es.index({
          index: '.fleet-agents',
          refresh: 'wait_for',
          id: agentId,
          document: {
            active: true,
            policy_id: policyId,
            type: 'PERMANENT',
            local_metadata: {},
            user_provided_metadata: {},
            enrolled_at: new Date().toISOString(),
          },
        });
      });

      afterEach(async () => {
        await es.deleteByQuery({
          index: '.fleet-actions',
          refresh: true,
          query: { match_all: {} },
          conflicts: 'proceed',
        });
        await es
          .delete({ index: '.fleet-agents', id: agentId, refresh: 'wait_for' })
          .catch(() => {});
        await supertest
          .post(`/api/fleet/agent_policies/delete`)
          .set('kbn-xsrf', 'xxxx')
          .send({ agentPolicyId: policyId })
          .catch(() => {});
      });

      it('lets an Agents: All user cancel and clears unenroll_timeout on the policy', async () => {
        const actionId = `${SCHEDULED_UNENROLL_ACTION_ID_PREFIX}${uuidv4()}`;
        await es.create({
          index: '.fleet-actions',
          refresh: 'wait_for',
          id: uuidv4(),
          document: {
            '@timestamp': new Date().toISOString(),
            expiration: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
            start_time: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
            agents: [agentId],
            action_id: actionId,
            data: {},
            type: 'UNENROLL',
          },
        });

        await supertestWithoutAuth
          .post(`/api/fleet/agents/actions/${actionId}/cancel`)
          .set('kbn-xsrf', 'xxxx')
          .auth(user.username, user.password)
          .expect(200);

        // The real assertion: the side effect actually happened. Before the fix the cancel still
        // returned 200, but unenroll_timeout stayed at 300 because the policy write was silently
        // denied, so the agent would be re-scheduled for unenroll.
        const { body: policyRes } = await supertest
          .get(`/api/fleet/agent_policies/${policyId}`)
          .expect(200);
        expect(policyRes.item.unenroll_timeout).to.be(0);
      });
    });

    describe('updating a custom integration with package policies (Settings: All + Integrations: All)', () => {
      // Editing a custom integration re-upgrades its package policies, and that bumps the revision of
      // the agent policies they belong to. The route requires Settings: All + Integrations: All,
      // neither of which owns the agent policy type, so the upgrade must run on an internal client.
      // Before the fix the upgrade 403'd on the agent policy write: the package was reinstalled and
      // the package policies upgraded, but the agent policies were never bumped and the route
      // answered 403.
      const settingsAndIntegrationsUser = testUsers.fleet_settings_all_int_all_only;
      // Control: has Agent policies: All too, so it could write the policy before the fix as well.
      const fleetAllUser = testUsers.fleet_all_int_all;

      const integrationName = `privileges-custom-${uuidv4().slice(0, 8)}`;
      let agentPolicyId: string;
      let packagePolicyId: string;

      const getRevision = async () => {
        const { body } = await supertest
          .get(`/api/fleet/agent_policies/${agentPolicyId}`)
          .expect(200);
        return body.item.revision as number;
      };

      const getInstalledVersion = async () => {
        const { body } = await supertest.get(`/api/fleet/epm/packages/${integrationName}`);
        return body.item.version as string;
      };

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

        const { body: policyRes } = await supertest
          .post('/api/fleet/agent_policies')
          .set('kbn-xsrf', 'xxxx')
          .send({ name: `custom-integration-policy-${uuidv4()}`, namespace: 'default' })
          .expect(200);
        agentPolicyId = policyRes.item.id;

        const { body: packagePolicyRes } = await supertest
          .post('/api/fleet/package_policies')
          .set('kbn-xsrf', 'xxxx')
          .send({
            name: `custom-integration-package-policy-${uuidv4()}`,
            namespace: 'default',
            policy_ids: [agentPolicyId],
            enabled: true,
            inputs: [],
            package: {
              name: integrationName,
              title: integrationName,
              version: await getInstalledVersion(),
            },
          })
          .expect(200);
        packagePolicyId = packagePolicyRes.item.id;
      });

      after(async () => {
        await supertest
          .post('/api/fleet/package_policies/delete')
          .set('kbn-xsrf', 'xxxx')
          .send({ packagePolicyIds: [packagePolicyId], force: true })
          .catch(() => {});
        await supertest
          .post('/api/fleet/agent_policies/delete')
          .set('kbn-xsrf', 'xxxx')
          .send({ agentPolicyId })
          .catch(() => {});
        await supertest
          .delete(`/api/fleet/epm/packages/${integrationName}/${await getInstalledVersion()}`)
          .set('kbn-xsrf', 'xxxx')
          .send({ force: true })
          .catch(() => {});
      });

      for (const [label, user] of [
        ['a Settings: All + Integrations: All user', settingsAndIntegrationsUser],
        ['a Fleet: All + Integrations: All user (control)', fleetAllUser],
      ] as const) {
        it(`lets ${label} edit it and bumps the agent policy revision`, async () => {
          const revisionBefore = await getRevision();
          const versionBefore = await getInstalledVersion();

          await supertestWithoutAuth
            .put(`/api/fleet/epm/custom_integrations/${integrationName}`)
            .set('kbn-xsrf', 'xxxx')
            .auth(user.username, user.password)
            .send({ readMeData: `# Updated by ${user.username}` })
            .expect(200);

          expect(await getInstalledVersion()).to.not.equal(versionBefore);
          // The real assertion: the agent policy was bumped. Before the fix the write was denied.
          expect(await getRevision()).to.be.greaterThan(revisionBefore);
        });
      }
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

      const integrationName = `privileges-copy-${uuidv4().slice(0, 8)}`;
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
        const { body: pkgRes } = await supertest.get(`/api/fleet/epm/packages/${integrationName}`);
        const version: string = pkgRes.item.version;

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
            package: { name: integrationName, title: integrationName, version },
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
        const { body } = await supertest.get(`/api/fleet/epm/packages/${integrationName}`);
        await supertest
          .delete(`/api/fleet/epm/packages/${integrationName}/${body.item?.version}`)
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
