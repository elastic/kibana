/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderPluginSetup } from '@kbn/agent-builder-server';
import { registerKIVisualizationGenerationAgentType } from './ki_visualization_generation_agent';

export {
  KI_VISUALIZATION_GENERATION_AGENT_ID,
  KI_VISUALIZATION_GENERATION_AGENT_TYPE_ID,
  kiVisualizationGenerationAgentType,
  registerKIVisualizationGenerationAgentType,
} from './ki_visualization_generation_agent';
export { installKIVisualizationGenerationAgent } from './install_ki_visualization_generation_agent';

export const registerSignificantEventsKIVisualizationGenerationAgentTypes = ({
  agentBuilder,
}: {
  agentBuilder: AgentBuilderPluginSetup;
}): void => {
  registerKIVisualizationGenerationAgentType(agentBuilder);
};
