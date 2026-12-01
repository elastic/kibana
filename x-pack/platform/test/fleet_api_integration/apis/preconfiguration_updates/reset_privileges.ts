/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';

import type { FtrProviderContext } from '../../../api_integration/ftr_provider_context';
import { setupTestUsers, testUsers } from '../test_users';

const PRECONFIGURED_POLICY_ID = 'preconfigured-reset-policy';
const RESET_ONE_PATH = `/internal/fleet/reset_preconfigured_agent_policies/${PRECONFIGURED_POLICY_ID}`;

// The reset routes run full Fleet setup and cleanup through the internal saved-object client, so a
// role that holds the route's required privileges (Agents: All + Agent policies: All + Settings:
// All + Integrations: Read) can reset even though it does not own write on every Fleet saved-object
// type. This test guards that: moving the handlers back to the request-scoped client would make the
// reset fail for this role.
export default function (providerContext: FtrProviderContext) {
  const { getService } = providerContext;
  const supertest = getService('supertest');
  const supertestWithoutAuth = getService('supertestWithoutAuth');
  const esArchiver = getService('esArchiver');
  const kibanaServer = getService('kibanaServer');
  const fleetAndAgents = getService('fleetAndAgents');

  const user = testUsers.fleet_reset_preconfig_role;

  describe('reset preconfigured agent policies privileges', function () {
    before(async () => {
      await esArchiver.load('x-pack/platform/test/fixtures/es_archives/fleet/empty_fleet_server');
      await kibanaServer.savedObjects.cleanStandardList();
      // Running Fleet setup reconciles the preconfigured agent policy from server config.
      await fleetAndAgents.setup();
      await setupTestUsers(getService('security'));
    });

    after(async () => {
      await kibanaServer.savedObjects.cleanStandardList();
      await esArchiver.unload('x-pack/platform/test/fixtures/es_archives/fleet/empty_fleet_server');
    });

    it('creates the preconfigured policy from config', async () => {
      const { body: res } = await supertest
        .get(`/api/fleet/agent_policies/${PRECONFIGURED_POLICY_ID}`)
        .expect(200);
      expect(res.item.is_preconfigured).to.be(true);
    });

    it('lets a role with the reset-route privileges restore a deleted preconfigured policy', async () => {
      // Delete the preconfigured policy first (as superuser). This writes a preconfiguration
      // deletion record, which normally stops setup from recreating the policy.
      await supertest
        .post(`/api/fleet/agent_policies/delete`)
        .set('kbn-xsrf', 'xxxx')
        .send({ agentPolicyId: PRECONFIGURED_POLICY_ID })
        .expect(200);
      await supertest.get(`/api/fleet/agent_policies/${PRECONFIGURED_POLICY_ID}`).expect(404);

      // Reset as the restricted role. Restoring the policy requires deleting the deletion record and
      // re-running setup through the internal client — writes this role cannot perform directly via
      // the saved-objects API.
      await supertestWithoutAuth
        .post(RESET_ONE_PATH)
        .set('kbn-xsrf', 'xxxx')
        .set('elastic-api-version', '2023-10-31')
        .set('x-elastic-internal-origin', 'Kibana')
        .auth(user.username, user.password)
        .expect(200);

      // The deletion record was cleaned up and the preconfigured policy is back.
      const { body: res } = await supertest
        .get(`/api/fleet/agent_policies/${PRECONFIGURED_POLICY_ID}`)
        .expect(200);
      expect(res.item.is_preconfigured).to.be(true);
    });
  });
}
