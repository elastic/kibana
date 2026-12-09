/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from 'expect';
import { expectDefaultFleetServer } from '@kbn/test-suites-xpack-platform/serverless/api_integration/services/default_fleet_setup';
import type { InternalRequestHeader, RoleCredentials } from '../../services';
import type { FtrProviderContext } from '../../ftr_provider_context';

export default function (ctx: FtrProviderContext) {
  const svlCommonApi = ctx.getService('svlCommonApi');
  const svlUserManager = ctx.getService('svlUserManager');
  const supertestWithoutAuth = ctx.getService('supertestWithoutAuth');

  describe('fleet with self-managed Fleet Server enabled', function () {
    let adminRoleAuthc: RoleCredentials;
    let viewerRoleAuthc: RoleCredentials;
    let internalReqHeader: InternalRequestHeader;
    let fleetServerHostId: string | undefined;
    let agentPolicyId: string | undefined;

    before(async () => {
      internalReqHeader = svlCommonApi.getInternalRequestHeader();
      expect(await expectDefaultFleetServer(ctx)).not.toBe('');

      adminRoleAuthc = await svlUserManager.createM2mApiKeyWithRoleScope('admin');
      viewerRoleAuthc = await svlUserManager.createM2mApiKeyWithRoleScope('viewer');
    });

    after(async () => {
      if (agentPolicyId) {
        await supertestWithoutAuth
          .post('/api/fleet/agent_policies/delete')
          .set(internalReqHeader)
          .set(adminRoleAuthc.apiKeyHeader)
          .send({ agentPolicyId });
      }
      if (fleetServerHostId) {
        await supertestWithoutAuth
          .delete(`/api/fleet/fleet_server_hosts/${fleetServerHostId}`)
          .set(internalReqHeader)
          .set(adminRoleAuthc.apiKeyHeader);
      }
      await svlUserManager.invalidateM2mApiKeyWithRoleScope(adminRoleAuthc);
      await svlUserManager.invalidateM2mApiKeyWithRoleScope(viewerRoleAuthc);
    });

    it('accepts request to create a Fleet Server host with a custom URL', async () => {
      const { body, status } = await supertestWithoutAuth
        .post('/api/fleet/fleet_server_hosts')
        .set(internalReqHeader)
        .set(adminRoleAuthc.apiKeyHeader)
        .send({
          name: 'Self-managed Fleet Server',
          host_urls: ['https://self-managed-fleet-server:8220'],
        });

      expect(status).toBe(200);
      expect(body.item).toEqual(
        expect.objectContaining({
          name: 'Self-managed Fleet Server',
          host_urls: ['https://self-managed-fleet-server:8220'],
        })
      );
      fleetServerHostId = body.item.id;
    });

    it('accepts request to update a Fleet Server host with a custom URL', async () => {
      const { status } = await supertestWithoutAuth
        .put(`/api/fleet/fleet_server_hosts/${fleetServerHostId}`)
        .set(internalReqHeader)
        .set(adminRoleAuthc.apiKeyHeader)
        .send({ host_urls: ['https://self-managed-fleet-server:8221'] });

      expect(status).toBe(200);
    });

    it('accepts request to create an agent policy using the custom Fleet Server host', async () => {
      const { body, status } = await supertestWithoutAuth
        .post('/api/fleet/agent_policies')
        .set(internalReqHeader)
        .set(adminRoleAuthc.apiKeyHeader)
        .send({
          name: 'Self-managed Fleet Server agents',
          namespace: 'default',
          fleet_server_host_id: fleetServerHostId,
        });

      expect(status).toBe(200);
      expect(body.item.fleet_server_host_id).toBe(fleetServerHostId);
      agentPolicyId = body.item.id;
    });

    it('returns the custom Fleet Server host in the full agent policy', async () => {
      const { body, status } = await supertestWithoutAuth
        .get(`/api/fleet/agent_policies/${agentPolicyId}/full`)
        .set(internalReqHeader)
        .set(adminRoleAuthc.apiKeyHeader);

      expect(status).toBe(200);
      expect(body.item.fleet.hosts).toEqual(['https://self-managed-fleet-server:8221']);
    });

    describe('Fleet Server setup privileges', () => {
      it('allows admin to set up a Fleet Server', async () => {
        const { body, status } = await supertestWithoutAuth
          .get('/api/fleet/check-permissions?fleetServerSetup=true')
          .set(internalReqHeader)
          .set(adminRoleAuthc.apiKeyHeader);

        expect(status).toBe(200);
        expect(body).toEqual({ success: true });
      });

      it('allows admin to generate a Fleet Server service token', async () => {
        const { body, status } = await supertestWithoutAuth
          .post('/api/fleet/service_tokens')
          .set(internalReqHeader)
          .set(adminRoleAuthc.apiKeyHeader)
          .send({});

        expect(status).toBe(200);
        expect(body).toEqual({ name: expect.any(String), value: expect.any(String) });
      });

      it('does not allow viewer to generate a Fleet Server service token', async () => {
        const { status } = await supertestWithoutAuth
          .post('/api/fleet/service_tokens')
          .set(internalReqHeader)
          .set(viewerRoleAuthc.apiKeyHeader)
          .send({});

        expect(status).toBe(403);
      });

      it('does not allow viewer to create a Fleet Server host', async () => {
        const { status } = await supertestWithoutAuth
          .post('/api/fleet/fleet_server_hosts')
          .set(internalReqHeader)
          .set(viewerRoleAuthc.apiKeyHeader)
          .send({
            name: 'Viewer Fleet Server',
            host_urls: ['https://viewer-fleet-server:8220'],
          });

        expect(status).toBe(403);
      });
    });
  });
}
