/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';

import type { FtrProviderContext } from '../../../api_integration/ftr_provider_context';
import { skipIfNoDockerRegistry } from '../../helpers';
import { setupTestUsers, testUsers } from '../test_users';

// Override keys that correspond to settings-managed configuration. Over REST these require
// Settings: All in addition to Agent policies: All.
const GATED_OVERRIDE_CASES = [
  { label: 'outputs', overrides: { outputs: { default: { hosts: ['https://es.example:9200'] } } } },
  { label: 'fleet', overrides: { fleet: { hosts: ['https://fleet.example:8220'] } } },
  {
    label: 'agent.download',
    overrides: { 'agent.download.sourceURI': 'https://artifacts.example' },
  },
  // Nested form of a gated sub-path: deep-merges identically to the dotted form, so it must be
  // gated too.
  {
    label: 'agent.download (nested)',
    overrides: { agent: { download: { sourceURI: 'https://artifacts.example' } } },
  },
];

// An override that any agent-policy-only user may set.
const UNGATED_OVERRIDE = { agent: { logging: { level: 'debug' } } };

export default function (providerContext: FtrProviderContext) {
  const { getService } = providerContext;
  const supertest = getService('supertest');
  const supertestWithoutAuth = getService('supertestWithoutAuth');
  const esArchiver = getService('esArchiver');
  const fleetAndAgents = getService('fleetAndAgents');
  const security = getService('security');

  const agentPoliciesAllOnly = testUsers.fleet_agent_policies_all_only;
  const agentPoliciesAndSettingsAll = testUsers.fleet_agent_policies_all_and_settings_all_only;

  describe('agent policy overrides - Settings-gated privileges', () => {
    skipIfNoDockerRegistry(providerContext);

    const createdPolicyIds: string[] = [];
    let seededPolicyId: string;

    before(async () => {
      await esArchiver.load('x-pack/platform/test/fixtures/es_archives/fleet/empty_fleet_server');
      await fleetAndAgents.setup();
      await setupTestUsers(security);

      // A policy the restricted user can target on the update path, created as superuser.
      const { body } = await supertest
        .post('/api/fleet/agent_policies')
        .set('kbn-xsrf', 'xxxx')
        .send({ name: `override-privs-${Date.now()}`, namespace: 'default' })
        .expect(200);
      seededPolicyId = body.item.id;
      createdPolicyIds.push(seededPolicyId);
    });

    after(async () => {
      for (const agentPolicyId of createdPolicyIds) {
        await supertest
          .post('/api/fleet/agent_policies/delete')
          .set('kbn-xsrf', 'xxxx')
          .send({ agentPolicyId });
      }
      await esArchiver.unload('x-pack/platform/test/fixtures/es_archives/fleet/empty_fleet_server');
    });

    describe('with only Agent policies: All', () => {
      for (const { label, overrides } of GATED_OVERRIDE_CASES) {
        it(`denies creating a policy with ${label} overrides (403)`, async () => {
          await supertestWithoutAuth
            .post('/api/fleet/agent_policies')
            .auth(agentPoliciesAllOnly.username, agentPoliciesAllOnly.password)
            .set('kbn-xsrf', 'xxxx')
            .send({ name: `denied-${label}-${Date.now()}`, namespace: 'default', overrides })
            .expect(403);
        });

        it(`denies updating a policy with ${label} overrides (403)`, async () => {
          await supertestWithoutAuth
            .put(`/api/fleet/agent_policies/${seededPolicyId}`)
            .auth(agentPoliciesAllOnly.username, agentPoliciesAllOnly.password)
            .set('kbn-xsrf', 'xxxx')
            .send({ name: `override-privs-${Date.now()}`, namespace: 'default', overrides })
            .expect(403);
        });
      }

      it('denies creating an agent + package policy with gated overrides (403)', async () => {
        await supertestWithoutAuth
          .post('/internal/fleet/agent_and_package_policies')
          .auth(agentPoliciesAllOnly.username, agentPoliciesAllOnly.password)
          .set('kbn-xsrf', 'xxxx')
          .send({
            name: `denied-with-pp-${Date.now()}`,
            namespace: 'default',
            overrides: { outputs: { default: { hosts: ['https://es.example:9200'] } } },
            package_policies: [],
          })
          .expect(403);
      });

      it('allows creating a policy with non-gated overrides (200)', async () => {
        const { body } = await supertestWithoutAuth
          .post('/api/fleet/agent_policies')
          .auth(agentPoliciesAllOnly.username, agentPoliciesAllOnly.password)
          .set('kbn-xsrf', 'xxxx')
          .send({
            name: `ungated-${Date.now()}`,
            namespace: 'default',
            overrides: UNGATED_OVERRIDE,
          })
          .expect(200);
        createdPolicyIds.push(body.item.id);
      });
    });

    describe('with Agent policies: All and Settings: All', () => {
      for (const { label, overrides } of GATED_OVERRIDE_CASES) {
        it(`allows creating a policy with ${label} overrides (200)`, async () => {
          const { body } = await supertestWithoutAuth
            .post('/api/fleet/agent_policies')
            .auth(agentPoliciesAndSettingsAll.username, agentPoliciesAndSettingsAll.password)
            .set('kbn-xsrf', 'xxxx')
            .send({ name: `allowed-${label}-${Date.now()}`, namespace: 'default', overrides })
            .expect(200);
          createdPolicyIds.push(body.item.id);
          expect(body.item.overrides).to.eql(overrides);
        });
      }
    });
  });
}
