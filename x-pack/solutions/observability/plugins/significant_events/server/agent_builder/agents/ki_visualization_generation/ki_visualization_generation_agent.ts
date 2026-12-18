/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderPluginSetup } from '@kbn/agent-builder-server';
import type { AgentTypeDefinition } from '@kbn/agent-builder-server/agents';
import { kiVisualizationGenerationAgentPrompt } from '@kbn/nightshift-ai';
import { KI_VISUALIZATION_GENERATION_SKILL_ID } from '../../skills/ki_visualization_generation';
import { KI_VISUALIZATION_GENERATION_AGENT_ID } from '../../../../common/constants';
import workflowInstructions from './instructions.md.text';

export { KI_VISUALIZATION_GENERATION_AGENT_ID };
export const KI_VISUALIZATION_GENERATION_AGENT_TYPE_ID =
  'platform.sig_events.ki-visualization-generation-type';

/** Runs headless during onboarding: it chooses a source's charts and stores none itself. */
export const kiVisualizationGenerationAgentType = {
  id: KI_VISUALIZATION_GENERATION_AGENT_TYPE_ID,
  name: 'KI Visualization Generation',
  description:
    "Chooses the charts worth showing for a source from its features, and validates each chart's ES|QL and columns against its data.",
  avatar_icon: 'logoElastic',
  baseConfiguration: {
    instructions: `${kiVisualizationGenerationAgentPrompt}\n\n${workflowInstructions}`,
    skill_ids: [KI_VISUALIZATION_GENERATION_SKILL_ID],
    enable_elastic_capabilities: false,
    connector_ids: [],
    tools: [],
  },
} as const satisfies AgentTypeDefinition;

export const registerKIVisualizationGenerationAgentType = (
  agentBuilder: AgentBuilderPluginSetup
): void => {
  agentBuilder.agents.registerType(kiVisualizationGenerationAgentType);
};
