/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FeatureFlagsStart } from '@kbn/core/server';
import { NIGHTSHIFT_API_PRIVILEGES } from '@kbn/nightshift-shared';
import {
  NIGHTSHIFT_ASSISTANT_AGENT_ID,
  NIGHTSHIFT_INVESTIGATION_AGENT_ID,
} from '@kbn/nightshift-investigations-plugin/server';
import type { ElasticAppsProvider } from '@kbn/elastic-apps-plugin/server';
import { isSignificantEventsFeatureFlagEnabled } from './feature_flags/is_significant_events_feature_flag_enabled';

export const createElasticAppsProvider = ({
  getFeatureFlags,
  isAssistantEnabled,
}: {
  getFeatureFlags: () => Promise<FeatureFlagsStart>;
  isAssistantEnabled: () => boolean;
}): ElasticAppsProvider => ({
  solution: 'observability',
  privileges: NIGHTSHIFT_API_PRIVILEGES,
  isEnabled: async () => isSignificantEventsFeatureFlagEnabled(await getFeatureFlags()),
  // A persisted assistant outlives its disabled type, and Agent Builder's `get` accepts it without a
  // gate, so it is listed only while enabled.
  getAgentIds: () =>
    isAssistantEnabled()
      ? [NIGHTSHIFT_ASSISTANT_AGENT_ID, NIGHTSHIFT_INVESTIGATION_AGENT_ID]
      : [NIGHTSHIFT_INVESTIGATION_AGENT_ID],
  serviceAccount: { namePrefix: 'nightshift-relay-agent-builder', roles: ['_nightshift_agent'] },
  // Least privilege, matching the `_nightshift_agent` predefined role.
  //
  // - Observability signals get direct ES read: the obs agent tools query them as this key
  //   (asCurrentUser). Broad conventional patterns cover APM/OTel logs, metrics and traces
  //   without regenerating the key when new data is onboarded.
  // - Nightshift gets `minimal_all`, not `read`, because the sandbox tools require
  //   `manage_nightshift`. `configure_nightshift` stays out. Connectors/LLM go through
  //   `actions` (read) via the internal Kibana client, so no grants on system/dot indices
  //   (unsupported in serverless) are needed.
  // - The agent's before/after workflows read and write the Wiki, memory and
  //   decision-tree AI indices as the caller.
  apiKey: {
    name: 'nightshift-relay-agent-builder',
    metadata: { managed: true, managed_by: 'nightshift-relay', type: 'agent_builder_converse' },
    kibana_role_descriptors: {
      nightshift_relay_agent_builder: {
        elasticsearch: {
          cluster: ['monitor_inference'],
          indices: [
            {
              names: ['traces-*', 'logs-*', 'metrics-*', 'apm-*'],
              privileges: ['read', 'view_index_metadata'],
            },
            {
              names: [
                'ai-index-idx-nightshift-wiki',
                'ai-index-idx-nightshift-semantic-memory',
                'ai-index-idx-nightshift-decision-trees',
              ],
              privileges: ['read', 'view_index_metadata', 'write', 'auto_configure'],
            },
          ],
          run_as: [],
        },
        kibana: [
          {
            spaces: ['*'],
            feature: {
              nightshift: ['minimal_all'],
              // `minimal_all` leaves out the sub-feature that starts a conversation with an
              // agent bound to a service account, like the Nightshift assistant.
              agentBuilder: ['minimal_all', 'invoke_bound_agents'],
              actions: ['read'],
              workflowsManagement: ['read'],
            },
          },
        ],
      },
    },
  },
});
