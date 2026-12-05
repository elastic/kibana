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
const DELETION_RECORD_TYPE = 'fleet-preconfiguration-deletion-record';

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

  const resetAsRestrictedRole = () =>
    supertestWithoutAuth
      .post(RESET_ONE_PATH)
      .set('kbn-xsrf', 'xxxx')
      .set('elastic-api-version', '2023-10-31')
      .set('x-elastic-internal-origin', 'Kibana')
      .auth(user.username, user.password);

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

    it('lets a role with the reset-route privileges reset an existing preconfigured policy', async () => {
      // Capture the policy's enrollment key before reset. Resetting an existing policy must clean up
      // its agents and enrollment keys (the path Fleet's debug UI uses) and recreate the policy from
      // config — so the original key must be gone afterwards.
      const keysBefore = await supertest
        .get(`/api/fleet/enrollment_api_keys?kuery=policy_id:"${PRECONFIGURED_POLICY_ID}"`)
        .expect(200);
      const originalKeyIds = keysBefore.body.items.map((k: any) => k.id);
      expect(originalKeyIds.length).to.be.greaterThan(0);

      await resetAsRestrictedRole().expect(200);

      // The policy is back and preconfigured...
      const { body: res } = await supertest
        .get(`/api/fleet/agent_policies/${PRECONFIGURED_POLICY_ID}`)
        .expect(200);
      expect(res.item.is_preconfigured).to.be(true);

      // ...and the cleanup ran: none of the original enrollment keys survive.
      const keysAfter = await supertest
        .get(`/api/fleet/enrollment_api_keys?kuery=policy_id:"${PRECONFIGURED_POLICY_ID}"`)
        .expect(200);
      const survivingOriginalKeys = keysAfter.body.items
        .map((k: any) => k.id)
        .filter((id: string) => originalKeyIds.includes(id));
      expect(survivingOriginalKeys).to.eql([]);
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

      // Confirm the deletion marker was written, so the reset below genuinely exercises deleting it.
      const markersBefore = await kibanaServer.savedObjects.find({ type: DELETION_RECORD_TYPE });
      expect(
        markersBefore.saved_objects.some((so: any) => so.attributes.id === PRECONFIGURED_POLICY_ID)
      ).to.be(true);

      // Reset as the restricted role. Restoring the policy requires deleting the deletion record and
      // re-running setup through the internal client — writes this role cannot perform directly via
      // the saved-objects API.
      await resetAsRestrictedRole().expect(200);

      // The deletion record was cleaned up and the preconfigured policy is back.
      const markersAfter = await kibanaServer.savedObjects.find({ type: DELETION_RECORD_TYPE });
      expect(
        markersAfter.saved_objects.some((so: any) => so.attributes.id === PRECONFIGURED_POLICY_ID)
      ).to.be(false);

      const { body: res } = await supertest
        .get(`/api/fleet/agent_policies/${PRECONFIGURED_POLICY_ID}`)
        .expect(200);
      expect(res.item.is_preconfigured).to.be(true);
    });
  });
}
