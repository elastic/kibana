/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderPluginSetup } from '@kbn/agent-builder-server';
import { registerDetectionsLearningAgentType } from './detections_learning_agent';

export {
  DETECTIONS_LEARNING_AGENT_ID,
  DETECTIONS_LEARNING_AGENT_TYPE_ID,
  detectionsLearningAgentType,
  registerDetectionsLearningAgentType,
} from './detections_learning_agent';
export { installDetectionsLearningAgent } from './install_detections_learning_agent';

export const registerSignificantEventsDetectionsLearningAgentTypes = ({
  agentBuilder,
}: {
  agentBuilder: AgentBuilderPluginSetup;
}): void => {
  registerDetectionsLearningAgentType(agentBuilder);
};
