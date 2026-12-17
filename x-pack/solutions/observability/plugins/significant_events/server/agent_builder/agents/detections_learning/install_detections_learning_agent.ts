/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AgentAccessControlMode } from '@kbn/agent-builder-common';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { AgentAvailabilityConfig } from '@kbn/agent-builder-server/agents';
import { assertNightshiftSpace } from '../../../lib/assert_nightshift_space';
import {
  DETECTIONS_LEARNING_AGENT_ID,
  DETECTIONS_LEARNING_AGENT_TYPE_ID,
  detectionsLearningAgentType,
} from './detections_learning_agent';

export const installDetectionsLearningAgent = async ({
  agentBuilder,
  spaceId,
  availability,
}: {
  agentBuilder: AgentBuilderPluginStart;
  spaceId: string;
  availability?: AgentAvailabilityConfig;
}): Promise<void> => {
  // Nightshift runs in the default space only, so this agent must not show up in another space.
  assertNightshiftSpace(spaceId);
  await agentBuilder.agents.ensure({
    spaceId,
    availability,
    agent: {
      id: DETECTIONS_LEARNING_AGENT_ID,
      type: DETECTIONS_LEARNING_AGENT_TYPE_ID,
      name: 'Detections Learning',
      description: detectionsLearningAgentType.description,
      labels: ['observability', 'significant-events', 'detections-learning'],
      avatar_symbol: 'DL',
      access_control: { access_mode: AgentAccessControlMode.Public },
      configuration: {
        tools: [],
        skill_ids: [],
        connector_ids: [],
      },
    },
  });
};
