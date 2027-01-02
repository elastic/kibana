/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';

type RoleDescriptor = Omit<estypes.SecurityPutRoleRequest, 'name'>;

/**
 * The roles of the Nightshift service accounts on stateful Elasticsearch, named like the accounts.
 * Serverless defines them in elasticsearch-controller as `_nightshift_agent`,
 * `_nightshift_automations` and `_nightshift_detection`; keep the grants in sync. Nightshift never creates these roles at
 * runtime: tests, evals and local development create them with
 * `ensureNightshiftServiceAccountRoles`.
 */
export const NIGHTSHIFT_STATEFUL_SERVICE_ACCOUNT_ROLES: Readonly<Record<string, RoleDescriptor>> = {
  nightshift_agent: {
    description:
      'Privileges for the service account of the nightshift agent. Assigned by Kibana; do not assign to users.',
    cluster: ['monitor_inference'],
    indices: [
      {
        names: [
          'ai-index-idx-nightshift-wiki',
          'ai-index-idx-nightshift-semantic-memory',
          'ai-index-idx-nightshift-decision-trees',
        ],
        privileges: ['read', 'view_index_metadata', 'write', 'auto_configure'],
        allow_restricted_indices: false,
      },
    ],
    applications: [
      {
        application: 'kibana-.kibana',
        privileges: [
          'feature_nightshift.minimal_all',
          'feature_agentBuilder.minimal_all',
          // Running an agent bound to a service account needs this sub-feature privilege;
          // `minimal_all` does not include it. See kibana#300175.
          'feature_agentBuilder.invoke_bound_agents',
          'feature_actions.read',
          'feature_workflowsManagement.read',
        ],
        resources: ['*'],
      },
    ],
    run_as: [],
  },
  nightshift_automations: {
    description:
      'Privileges for the service account of nightshift automations. Assigned by Kibana; do not assign to users.',
    cluster: ['monitor_inference'],
    indices: [
      {
        names: ['.slo-observability.*'],
        privileges: ['read', 'view_index_metadata'],
        allow_restricted_indices: false,
      },
    ],
    applications: [
      {
        application: 'kibana-.kibana',
        privileges: [
          'feature_agenticInvestigations.minimal_read',
          'feature_agenticInvestigations.investigations_all',
          'feature_alerting_v2_rules.read',
          'feature_alerting_v2_alerts.read',
          'feature_slo.read',
          // Reads the alerts of every observability rule type (APM, infrastructure, logs, custom
          // threshold, Elasticsearch query, SLO, synthetics and uptime), so an automation can look
          // up the alert that triggered it. Alerts only: no rule access, and no Security alerts.
          'feature_observabilityAlerts.read',
          'feature_agentBuilder.minimal_all',
          // Running an agent bound to a service account needs this sub-feature privilege;
          // `minimal_all` does not include it. See kibana#300175.
          'feature_agentBuilder.invoke_bound_agents',
          'feature_actions.read',
        ],
        resources: ['*'],
      },
    ],
    run_as: [],
  },
  nightshift_detection: {
    description:
      'Privileges for the service account the Nightshift detection engine runs as. Assigned by Kibana; do not assign to users.',
    cluster: [
      // Calls the LLM through an inference endpoint (feature identification, query generation).
      'monitor_inference',
      // Source data is read across every linked project.
      'read_project_routing',
    ],
    indices: [
      {
        // Source data. A source is any ES|QL query, read through the source's view, and the
        // caller needs read on the indices behind it: an explicit index it cannot read fails the
        // query with a 403, while a wildcard silently skips what it cannot read. Saving a source
        // checks that its author has read on every local index the query names (remote targets
        // are not checked), but the query can name any of them, so the account reads every index
        // except system ones, the pattern the `viewer` role uses.
        // `.rule-events`, `.alert-actions` and the `.significant_events-*` data streams need no
        // grant: the `nightshift` feature privilege below carries implicit read on them, and
        // Kibana writes them as the internal user.
        names: ['/~(([.]|ilm-history-).*)/'],
        privileges: ['read', 'view_index_metadata', 'read_view_metadata'],
        allow_restricted_indices: false,
      },
      {
        // Each signal's evidence query reads alert indices as this account; we exclude Security.
        names: ['.alerts-observability.*', '.alerts-stack.*', '.alerts-ml.*'],
        privileges: ['read', 'view_index_metadata'],
        allow_restricted_indices: false,
      },
      {
        // The engine reads the SLO behind an SLO burn rate alert.
        names: ['.slo-observability.*'],
        privileges: ['read', 'view_index_metadata'],
        allow_restricted_indices: false,
      },
    ],
    applications: [
      {
        application: 'kibana-.kibana',
        privileges: [
          // `manage_nightshift`, which every detection engine route requires.
          'feature_nightshift.minimal_all',
          'feature_slo.read',
          // The KI extraction `ai.agent` step runs agents as the account.
          'feature_agentBuilder.read',
          // The stack connectors a run may name: the LLM lookup lists them through Actions, and a
          // connector it cannot list is reported as not found.
          'feature_actions.read',
        ],
        resources: ['*'],
      },
    ],
    run_as: [],
  },
};

/**
 * Creates or updates the roles of the Nightshift service accounts on stateful Elasticsearch, local
 * or Cloud. Does nothing on Serverless, whose `_`-prefixed predefined roles cannot be created.
 */
export const ensureNightshiftServiceAccountRoles = async (
  esClient: { security: { putRole: (params: estypes.SecurityPutRoleRequest) => Promise<unknown> } },
  { isServerless }: { isServerless: boolean }
): Promise<void> => {
  if (isServerless) {
    return;
  }
  await Promise.all(
    Object.entries(NIGHTSHIFT_STATEFUL_SERVICE_ACCOUNT_ROLES).map(([name, role]) =>
      esClient.security.putRole({ name, ...role })
    )
  );
};
