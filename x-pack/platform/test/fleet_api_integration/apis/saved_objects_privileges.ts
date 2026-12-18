/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FtrProviderContext } from '../../api_integration/ftr_provider_context';
import { runPrivilegeTests } from '../privileges_helpers';
import { setupTestUsers, testUsers } from './test_users';

// Regression tests: Fleet sub-feature privileges must not grant write on the
// generic `/api/saved_objects/*` routes for saved object types the sub-feature does not own.
// Otherwise a role that holds only, say, "Agent policies: All" can raw-write an output
// (`ingest-outputs`) and redirect agent traffic, bypassing Fleet's own route authorization.
//
// The saved object authorization check runs before the object is loaded, so these tests target
// non-existent ids: a role without write on the type gets 403 regardless, and a role that owns the
// type passes authorization and gets 404 (object not found). That makes the test assert purely on
// the privilege boundary without seeding — or mutating — any real Fleet object.
//
// `read` is intentionally still broad (Fleet routes read cross-type for policy compilation), so
// these tests only assert the write (`PUT /api/saved_objects/<type>/<id>`) matrix.

const NON_EXISTENT_ID = 'so-privileges-does-not-exist';

export default function (providerContext: FtrProviderContext) {
  const { getService } = providerContext;
  const supertestWithoutAuth = getService('supertestWithoutAuth');

  const soPath = (type: string) => `/api/saved_objects/${type}/${NON_EXISTENT_ID}?overwrite=true`;
  const soReadPath = (type: string) => `/api/saved_objects/${type}/${NON_EXISTENT_ID}`;

  // 404 = authorization passed (type is owned), object just does not exist.
  // 403 = authorization denied (type not owned by this sub-feature).
  const outputWriteScenarios = [
    { user: testUsers.fleet_all_only, statusCode: 404 },
    { user: testUsers.fleet_settings_all_only, statusCode: 404 }, // owns outputs
    { user: testUsers.fleet_agent_policies_all_only, statusCode: 403 }, // the reported path
    { user: testUsers.fleet_agents_all_only, statusCode: 403 },
    { user: testUsers.integr_all_only, statusCode: 403 },
    { user: testUsers.fleet_generate_report_only, statusCode: 403 },
    { user: testUsers.fleet_settings_read_only, statusCode: 403 },
    { user: testUsers.fleet_no_access, statusCode: 403 },
  ];

  const agentPolicyWriteScenarios = [
    { user: testUsers.fleet_all_only, statusCode: 404 },
    { user: testUsers.fleet_agent_policies_all_only, statusCode: 404 }, // owns agent policies
    { user: testUsers.fleet_settings_all_only, statusCode: 403 },
    { user: testUsers.fleet_agents_all_only, statusCode: 403 },
    { user: testUsers.integr_all_only, statusCode: 403 },
    { user: testUsers.fleet_generate_report_only, statusCode: 403 },
    { user: testUsers.fleet_agent_policies_read_only, statusCode: 403 },
    { user: testUsers.fleet_no_access, statusCode: 403 },
  ];

  const packagePolicyWriteScenarios = [
    { user: testUsers.fleet_all_only, statusCode: 404 },
    // Both Agent policies and Integrations legitimately own package-policy write.
    { user: testUsers.fleet_agent_policies_all_only, statusCode: 404 },
    { user: testUsers.integr_all_only, statusCode: 404 }, // Integrations: All retains pkg-policy write
    { user: testUsers.fleet_settings_all_only, statusCode: 403 },
    { user: testUsers.fleet_agents_all_only, statusCode: 403 },
    { user: testUsers.fleet_generate_report_only, statusCode: 403 },
    { user: testUsers.fleet_no_access, statusCode: 403 },
  ];

  // Reads stay broad: narrowing `savedObject.all` (which grants read + write) must not take away
  // reads a sub-feature had before. An Integrations: All user does not own outputs for writing, but
  // must still be able to read them. 404 = read authorization passed (object just absent); a 403
  // here would mean the broad `read` grant was lost.
  const outputReadScenarios = [
    { user: testUsers.fleet_all_only, statusCode: 404 },
    { user: testUsers.fleet_settings_all_only, statusCode: 404 },
    { user: testUsers.fleet_agent_policies_all_only, statusCode: 404 },
    { user: testUsers.integr_all_only, statusCode: 404 }, // read retained despite narrowed writes
    { user: testUsers.fleet_generate_report_only, statusCode: 404 },
    { user: testUsers.fleet_no_access, statusCode: 403 },
  ];

  const ROUTES = [
    {
      method: 'PUT',
      path: () => soPath('ingest-outputs'),
      scenarios: outputWriteScenarios,
      send: { attributes: { name: 'so-privileges output', type: 'elasticsearch' } },
    },
    {
      method: 'GET',
      path: () => soReadPath('ingest-outputs'),
      scenarios: outputReadScenarios,
    },
    {
      method: 'PUT',
      path: () => soPath('fleet-agent-policies'),
      scenarios: agentPolicyWriteScenarios,
      send: { attributes: { name: 'so-privileges agent policy' } },
    },
    {
      method: 'PUT',
      path: () => soPath('fleet-package-policies'),
      scenarios: packagePolicyWriteScenarios,
      send: { attributes: { name: 'so-privileges package policy' } },
    },
  ];

  describe('saved_objects_privileges (raw /api/saved_objects write)', () => {
    before(async () => {
      await setupTestUsers(getService('security'));
    });

    runPrivilegeTests(ROUTES, supertestWithoutAuth);
  });
}
