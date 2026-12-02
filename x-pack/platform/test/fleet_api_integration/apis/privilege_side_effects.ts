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

  describe('sub-feature privilege side effects', () => {
    before(async () => {
      await esArchiver.load('x-pack/platform/test/fixtures/es_archives/fleet/empty_fleet_server');
      await fleetAndAgents.setup();
      await setupTestUsers(getService('security'));
    });

    after(async () => {
      await esArchiver.unload('x-pack/platform/test/fixtures/es_archives/fleet/empty_fleet_server');
    });

    describe('creating a non-ES default output (Settings: All)', () => {
      // Creating a non-Elasticsearch default output reassigns the data output of Fleet Server,
      // Synthetics and agentless policies that have no data_output_id. That reassignment writes agent
      // policies — a type a Settings: All user does not own — so it must run on the internal client.
      // Before the fix, create 403s here (inside that reassignment) even though the caller may
      // legitimately manage outputs.
      const user = testUsers.fleet_settings_all_only;
      let esDefaultOutputId: string;
      let fleetServerPolicyId: string;
      let createdOutputId: string | undefined;

      before(async () => {
        // A Fleet Server policy with no data_output_id is what makes the reassignment write fire:
        // creating a logstash default pins this policy to the previous (ES) default, which is the
        // agent-policy write that 403s pre-fix. On the create path the policy is discovered through
        // its fleet_server package policy (not the has_fleet_server flag alone), so force-install the
        // package first — same setup as apis/outputs/crud.ts.
        const { body: pkgRes } = await supertest
          .get(`/api/fleet/epm/packages/fleet_server`)
          .set('kbn-xsrf', 'xxxx')
          .expect(200);
        await supertest
          .post(`/api/fleet/epm/packages/fleet_server/${pkgRes.item.version}`)
          .set('kbn-xsrf', 'xxxx')
          .send({ force: true })
          .expect(200);

        const { body: policyRes } = await supertest
          .post(`/api/fleet/agent_policies`)
          .set('kbn-xsrf', 'xxxx')
          .send({
            name: `fleet-server-side-effect-${uuidv4()}`,
            namespace: 'default',
            has_fleet_server: true,
          })
          .expect(200);
        fleetServerPolicyId = policyRes.item.id;

        const { body: outputsRes } = await supertest.get(`/api/fleet/outputs`).expect(200);
        esDefaultOutputId = outputsRes.items.find((o: any) => o.is_default).id;
      });

      after(async () => {
        await supertest
          .post(`/api/fleet/agent_policies/delete`)
          .set('kbn-xsrf', 'xxxx')
          .send({ agentPolicyId: fleetServerPolicyId })
          .catch(() => {});
      });

      afterEach(async () => {
        if (createdOutputId) {
          // An output cannot be deleted while it is the default, so restore the ES default first.
          await supertest
            .put(`/api/fleet/outputs/${esDefaultOutputId}`)
            .set('kbn-xsrf', 'xxxx')
            .send({ is_default: true })
            .expect(200);
          await supertest
            .delete(`/api/fleet/outputs/${createdOutputId}`)
            .set('kbn-xsrf', 'xxxx')
            .expect(200);
          createdOutputId = undefined;
        }
      });

      it('lets a Settings: All user create a default logstash output and reassigns policy data outputs', async () => {
        const { body: createRes } = await supertestWithoutAuth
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
          .expect(200);

        createdOutputId = createRes.item.id;
        expect(createRes.item.is_default).to.be(true);
        expect(createRes.item.type).to.be('logstash');

        // The reassignment ran through the internal client: the Fleet Server policy that followed the
        // ES default now pins it explicitly, rather than silently switching to the new logstash
        // output. Pre-fix this write 403s (and the create would have failed above).
        const { body: policyRes } = await supertest
          .get(`/api/fleet/agent_policies/${fleetServerPolicyId}`)
          .expect(200);
        expect(policyRes.item.data_output_id).to.be(esDefaultOutputId);
      });
    });

    describe('cancelling a scheduled unenroll (Agents: All)', () => {
      // Cancelling a scheduled UNENROLL clears unenroll_timeout on the affected agent policies. That
      // write targets agent policies — a type an Agents: All user does not own — so it must run on
      // the internal client. Before the fix the write 403s, the error is only logged, and the cancel
      // returns success while the task re-schedules the same agents for unenroll on the next tick.
      const user = testUsers.fleet_agent_policies_all_and_agents_all_only;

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
  });
}
