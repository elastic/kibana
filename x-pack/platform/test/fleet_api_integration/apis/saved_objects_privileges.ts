/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FtrProviderContext } from '../../api_integration/ftr_provider_context';
import { runPrivilegeTests } from '../privileges_helpers';
import { setupTestUsers, testUsers } from './test_users';

// Regression tests for security#16356: Fleet sub-feature privileges must not grant write on the
// generic `/api/saved_objects/*` routes for saved object types the sub-feature does not own.
// Otherwise a role that holds only, say, "Agent policies: All" can raw-write an output
// (`ingest-outputs`) and redirect agent traffic, bypassing Fleet's own route authorization.
//
// `read` is intentionally still broad (Fleet routes read cross-type for policy compilation), so
// these tests only assert the write (`PUT /api/saved_objects/<type>/<id>`) matrix.

const OUTPUT_SO_ID = 'so-privileges-output-1';
const AGENT_POLICY_SO_ID = 'so-privileges-agent-policy-1';
const PACKAGE_POLICY_SO_ID = 'so-privileges-package-policy-1';

export default function (providerContext: FtrProviderContext) {
  const { getService } = providerContext;
  const supertestWithoutAuth = getService('supertestWithoutAuth');
  const esArchiver = getService('esArchiver');
  const kibanaServer = getService('kibanaServer');

  const soPath = (type: string, id: string) => `/api/saved_objects/${type}/${id}?overwrite=true`;

  // Only superuser (fleet_all_only) and the sub-feature that owns the type may raw-write it.
  const outputWriteScenarios = [
    { user: testUsers.fleet_all_only, statusCode: 200 },
    { user: testUsers.fleet_settings_all_only, statusCode: 200 }, // owns outputs
    { user: testUsers.fleet_agent_policies_all_only, statusCode: 403 }, // the reported path
    { user: testUsers.fleet_agents_all_only, statusCode: 403 },
    { user: testUsers.fleet_settings_read_only, statusCode: 403 },
    { user: testUsers.fleet_no_access, statusCode: 403 },
  ];

  const agentPolicyWriteScenarios = [
    { user: testUsers.fleet_all_only, statusCode: 200 },
    { user: testUsers.fleet_agent_policies_all_only, statusCode: 200 }, // owns agent policies
    { user: testUsers.fleet_settings_all_only, statusCode: 403 },
    { user: testUsers.fleet_agents_all_only, statusCode: 403 },
    { user: testUsers.fleet_agent_policies_read_only, statusCode: 403 },
    { user: testUsers.fleet_no_access, statusCode: 403 },
  ];

  const packagePolicyWriteScenarios = [
    { user: testUsers.fleet_all_only, statusCode: 200 },
    // Both Agent policies and Integrations legitimately own package-policy write.
    { user: testUsers.fleet_agent_policies_all_only, statusCode: 200 },
    { user: testUsers.fleet_settings_all_only, statusCode: 403 },
    { user: testUsers.fleet_agents_all_only, statusCode: 403 },
    { user: testUsers.fleet_no_access, statusCode: 403 },
  ];

  const ROUTES = [
    {
      method: 'PUT',
      path: () => soPath('ingest-outputs', OUTPUT_SO_ID),
      scenarios: outputWriteScenarios,
      send: { attributes: { name: 'so-privileges output', type: 'elasticsearch' } },
    },
    {
      method: 'PUT',
      path: () => soPath('fleet-agent-policies', AGENT_POLICY_SO_ID),
      scenarios: agentPolicyWriteScenarios,
      send: { attributes: { name: 'so-privileges agent policy' } },
    },
    {
      method: 'PUT',
      path: () => soPath('fleet-package-policies', PACKAGE_POLICY_SO_ID),
      scenarios: packagePolicyWriteScenarios,
      send: { attributes: { name: 'so-privileges package policy' } },
    },
  ];

  describe('saved_objects_privileges (raw /api/saved_objects write, security#16356)', () => {
    before(async () => {
      await esArchiver.load('x-pack/platform/test/fixtures/es_archives/fleet/empty_fleet_server');
      await kibanaServer.savedObjects.cleanStandardList();
      await setupTestUsers(getService('security'));

      // Seed the target objects with known ids so the raw PUT targets an existing document and a
      // 403 can only come from the privilege check (not from a missing object).
      await kibanaServer.savedObjects.create({
        type: 'ingest-outputs',
        id: OUTPUT_SO_ID,
        overwrite: true,
        attributes: {
          name: 'so-privileges output',
          type: 'elasticsearch',
          hosts: ['https://test.fr'],
          is_default: false,
          is_default_monitoring: false,
        },
      });
      await kibanaServer.savedObjects.create({
        type: 'fleet-agent-policies',
        id: AGENT_POLICY_SO_ID,
        overwrite: true,
        attributes: {
          name: 'so-privileges agent policy',
          namespace: 'default',
          is_managed: false,
          revision: 1,
          updated_at: new Date().toISOString(),
          updated_by: 'system',
        },
      });
      await kibanaServer.savedObjects.create({
        type: 'fleet-package-policies',
        id: PACKAGE_POLICY_SO_ID,
        overwrite: true,
        attributes: {
          name: 'so-privileges package policy',
          namespace: 'default',
          enabled: true,
          revision: 1,
          inputs: [],
          policy_ids: [],
        },
      });
    });

    after(async () => {
      await kibanaServer.savedObjects.cleanStandardList();
      await esArchiver.unload('x-pack/platform/test/fixtures/es_archives/fleet/empty_fleet_server');
    });

    runPrivilegeTests(ROUTES, supertestWithoutAuth);
  });
}
