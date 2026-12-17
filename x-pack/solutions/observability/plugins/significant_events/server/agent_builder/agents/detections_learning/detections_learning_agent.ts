/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderPluginSetup } from '@kbn/agent-builder-server';
import type { AgentTypeDefinition } from '@kbn/agent-builder-server/agents';
import { DETECTIONS_LEARNING_AGENT_ID } from '../../../../common/constants';
import { DETECTIONS_LEARNING_SKILL_ID } from '../../skills/detections_learning';
import instructions from './instructions.md.text';

export { DETECTIONS_LEARNING_AGENT_ID };
export const DETECTIONS_LEARNING_AGENT_TYPE_ID =
  'platform.significant-events.detections-learning-type';

export const detectionsLearningAgentType = {
  id: DETECTIONS_LEARNING_AGENT_TYPE_ID,
  name: 'Detections Learning',
  description:
    'Reviews a finished investigation and saves ES|QL detection queries that would have caught the same issue earlier.',
  avatar_icon: 'logoElastic',
  baseConfiguration: {
    instructions,
    skill_ids: [DETECTIONS_LEARNING_SKILL_ID],
    enable_elastic_capabilities: false,
    connector_ids: [],
    tools: [],
  },
} as const satisfies AgentTypeDefinition;

export const registerDetectionsLearningAgentType = (
  agentBuilder: AgentBuilderPluginSetup
): void => {
  agentBuilder.agents.registerType(detectionsLearningAgentType);
};
