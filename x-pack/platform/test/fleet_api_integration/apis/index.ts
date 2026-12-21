/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setupTestUsers } from './test_users';
import type { FtrProviderContext } from '../../api_integration/ftr_provider_context';

export default function ({ loadTestFile, getService }: FtrProviderContext) {
  // total runtime ~ 4m
  describe('Fleet Endpoints', function () {
    before(async () => {
      await setupTestUsers(getService('security'));
    });

    // Fleet setup
    loadTestFile(require.resolve('./fleet_setup')); // ~ 6s
    loadTestFile(require.resolve('./policy_base_id_backfill')); // ~ 1m

    loadTestFile(require.resolve('./policy_secrets')); // ~40s

    loadTestFile(require.resolve('./enrollment_api_keys/crud')); // ~ 20s
    loadTestFile(require.resolve('./enrollment_api_keys/bulk_delete')); // ~ 20s
    loadTestFile(require.resolve('./enrollment_api_keys/privileges')); // ~ 20s

    // Data Streams
    loadTestFile(require.resolve('./data_streams')); // ~ 20s

    // Settings
    loadTestFile(require.resolve('./settings')); // ~ 7s

    // Service tokens
    loadTestFile(require.resolve('./service_tokens')); // ~ 2s

    // Outputs
    loadTestFile(require.resolve('./outputs')); // ~ 1m 30s

    // Download sources
    loadTestFile(require.resolve('./download_sources')); // ~ 15s

    // Telemetry
    loadTestFile(require.resolve('./fleet_telemetry')); // ~ 30s

    // Integrations
    loadTestFile(require.resolve('./integrations')); // ~ 8s

    // Fleet server hosts
    loadTestFile(require.resolve('./fleet_server_hosts/crud')); // ~ 9s

    // Fleet proxies
    loadTestFile(require.resolve('./fleet_proxies/crud')); // ~ 20s

    // Uninstall tokens
    loadTestFile(require.resolve('./uninstall_token/get')); // ~ 20s
    loadTestFile(require.resolve('./uninstall_token/privileges')); // ~ 20s

    // Uninstall tokens
    loadTestFile(require.resolve('./fleet_settings_privileges')); // ~ 1m

    // Cloud connectors
    loadTestFile(require.resolve('./cloud_connector'));

    // Cloud onboarding deployments
    loadTestFile(require.resolve('./cloud_onboarding_deployment'));

    // Settings read API response fields
    loadTestFile(require.resolve('./fleet_settings_response_fields'));

    // Raw /api/saved_objects access privileges
    loadTestFile(require.resolve('./saved_objects_privileges'));

    // Sub-feature privilege side effects (internal-client writes on route actions)
    loadTestFile(require.resolve('./privilege_side_effects'));
  });
}
