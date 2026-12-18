/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderPluginSetup } from '@kbn/agent-builder-server';
import { registerKIDashboardGenerationAgentType } from './ki_dashboard_generation_agent';

export {
  KI_DASHBOARD_GENERATION_AGENT_ID,
  KI_DASHBOARD_GENERATION_AGENT_TYPE_ID,
  kiDashboardGenerationAgentType,
  registerKIDashboardGenerationAgentType,
} from './ki_dashboard_generation_agent';
export { installKIDashboardGenerationAgent } from './install_ki_dashboard_generation_agent';

export const registerSignificantEventsKIDashboardGenerationAgentTypes = ({
  agentBuilder,
}: {
  agentBuilder: AgentBuilderPluginSetup;
}): void => {
  registerKIDashboardGenerationAgentType(agentBuilder);
};
