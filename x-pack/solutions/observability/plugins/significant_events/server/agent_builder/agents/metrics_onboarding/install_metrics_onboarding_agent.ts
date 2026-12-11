/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AgentAccessControlMode } from '@kbn/agent-builder-common';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { AgentAvailabilityConfig } from '@kbn/agent-builder-server/agents';
import {
  METRICS_ONBOARDING_AGENT_ID,
  METRICS_ONBOARDING_AGENT_TYPE_ID,
  METRICS_ONBOARDING_GENERIC_AGENT_ID,
  METRICS_ONBOARDING_GENERIC_AGENT_TYPE_ID,
  metricsOnboardingAgentType,
  metricsOnboardingGenericAgentType,
} from './metrics_onboarding_agent';
import { assertNightshiftSpace } from '../../../lib/assert_nightshift_space';

export const installMetricsOnboardingAgent = async ({
  agentBuilder,
  spaceId,
  availability,
}: {
  agentBuilder: AgentBuilderPluginStart;
  spaceId: string;
  availability?: AgentAvailabilityConfig;
}): Promise<void> => {
  assertNightshiftSpace(spaceId);
  for (const [id, type, definition] of [
    [METRICS_ONBOARDING_AGENT_ID, METRICS_ONBOARDING_AGENT_TYPE_ID, metricsOnboardingAgentType],
    [
      METRICS_ONBOARDING_GENERIC_AGENT_ID,
      METRICS_ONBOARDING_GENERIC_AGENT_TYPE_ID,
      metricsOnboardingGenericAgentType,
    ],
  ] as const) {
    await agentBuilder.agents.ensure({
      spaceId,
      availability,
      agent: {
        id,
        type,
        name: definition.name,
        description: definition.description,
        labels: ['observability', 'significant-events', 'metrics-onboarding'],
        avatar_symbol: 'MO',
        access_control: { access_mode: AgentAccessControlMode.Public },
        configuration: {
          tools: [],
          skill_ids: [],
          connector_ids: [],
        },
      },
    });
  }
};
