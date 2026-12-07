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
  KI_VISUALIZATION_GENERATION_AGENT_ID,
  KI_VISUALIZATION_GENERATION_AGENT_TYPE_ID,
  kiVisualizationGenerationAgentType,
} from './ki_visualization_generation_agent';
import { assertNightshiftSpace } from '../../../lib/assert_nightshift_space';

/** Creates the KI visualization generation agent in a space, or leaves the existing one as it is. */
export const installKIVisualizationGenerationAgent = async ({
  agentBuilder,
  spaceId,
  availability,
}: {
  agentBuilder: AgentBuilderPluginStart;
  spaceId: string;
  availability?: AgentAvailabilityConfig;
}): Promise<void> => {
  // Nightshift runs in the default space only, so the agent must not show up in another space's
  // Agent Builder.
  assertNightshiftSpace(spaceId);
  await agentBuilder.agents.ensure({
    spaceId,
    availability,
    agent: {
      id: KI_VISUALIZATION_GENERATION_AGENT_ID,
      type: KI_VISUALIZATION_GENERATION_AGENT_TYPE_ID,
      name: 'KI Visualization Generation',
      description: kiVisualizationGenerationAgentType.description,
      labels: ['observability', 'significant-events', 'ki-visualization-generation'],
      avatar_symbol: 'VG',
      access_control: { access_mode: AgentAccessControlMode.Public },
      configuration: {
        tools: [],
        skill_ids: [],
        connector_ids: [],
      },
    },
  });
};
