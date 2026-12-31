/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export default function loadTests({ loadTestFile }) {
  describe('Agent policies', () => {
    loadTestFile(require.resolve('./agent_policy_with_agents_setup'));
    loadTestFile(require.resolve('./agent_policy'));
    loadTestFile(require.resolve('./agent_policy_datastream_permissions'));
    loadTestFile(require.resolve('./privileges'));
    loadTestFile(require.resolve('./full_policy_proxy_secret_redaction'));
    loadTestFile(require.resolve('./full_policy_fleet_server_ssl'));
    loadTestFile(require.resolve('./agent_policy_root_integrations'));
    loadTestFile(require.resolve('./create_standalone_api_key'));
    loadTestFile(require.resolve('./create_managed_otlp_api_key'));
    loadTestFile(require.resolve('./agent_policy_outputs'));
    loadTestFile(require.resolve('./cleanup_agent_policy_revisions'));
    loadTestFile(require.resolve('./package_policies_summary'));
    loadTestFile(require.resolve('./version_specific_policies'));
    loadTestFile(require.resolve('./policy_base_id'));
    loadTestFile(require.resolve('./agent_policy_otel_routing'));
    loadTestFile(require.resolve('./agent_policy_otel_output'));
    loadTestFile(require.resolve('./agent_policy_otel_version_variants'));
    loadTestFile(require.resolve('./agent_policy_otel_overrides'));
    loadTestFile(require.resolve('./agent_policy_overrides'));
    loadTestFile(require.resolve('./agent_policy_override_privileges'));
    loadTestFile(require.resolve('./agent_policy_input_logfile_dataset'));
  });
}
