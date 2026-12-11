/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentCapabilities } from '@kbn/agent-builder-common';
import type { AgentBuilderPluginSetup } from '@kbn/agent-builder-server';
import type { AgentBaseConfiguration, AgentTypeDefinition } from '@kbn/agent-builder-server/agents';
import { buildReinforcementSystemPrompt } from '@kbn/nightshift-decision-trees';
import {
  NIGHTSHIFT_BOUND_DECISION_TREE_HYDRATE_WORKFLOW_ID,
  getNightshiftBoundHookWorkflowId,
} from '@kbn/workflows/managed';
import { NIGHTSHIFT_AGENT_CAPABILITIES } from '../investigation';
import { SANDBOX_STR_REPLACE_TOOL_ID } from '../../tools/sandbox_bash/str_replace_tool';
import { SANDBOX_WRITE_FILE_TOOL_ID } from '../../tools/sandbox_bash/write_file_tool';
import {
  DECISION_TREE_PROMPT_TOOLS,
  DECISION_TREE_SUBMIT_TOOL_ID,
} from '../../tools/decision_tree';
import { NIGHTSHIFT_DECISION_TREE_REINFORCEMENT_AGENT_ID } from '../../../common';

export { NIGHTSHIFT_DECISION_TREE_REINFORCEMENT_AGENT_ID };
export const NIGHTSHIFT_DECISION_TREE_REINFORCEMENT_AGENT_TYPE_ID =
  'platform.sig_events.decision-tree-reinforcement-type';

/**
 * Only the file tools, deliberately. The agent reasons from the transcript it is handed, so bash
 * and telemetry access would let it re-investigate instead of distilling what already happened.
 */
const SANDBOX_FILE_TOOL_IDS = [SANDBOX_STR_REPLACE_TOOL_ID, SANDBOX_WRITE_FILE_TOOL_ID] as const;

export const DECISION_TREE_REINFORCEMENT_AGENT_NAME = 'Nightshift Decision Tree Reinforcement';
export const DECISION_TREE_REINFORCEMENT_AGENT_DESCRIPTION =
  'Distills a finished investigation into a reusable Mermaid decision tree, merging this run ' +
  'into the existing tree for the symptom and recording what a human had to correct.';

/**
 * The reinforcement agent edits decision-tree files in the sandbox and submits one result, so on
 * top of the shared Nightshift capabilities (which already drop Agent Builder's virtual filesystem
 * `bash` tool) it also drops the generic attachment tools.
 */
const DECISION_TREE_REINFORCEMENT_CAPABILITIES: AgentCapabilities = {
  ...NIGHTSHIFT_AGENT_CAPABILITIES,
  attachment_tools: { enabled: false },
};

const getBaseConfiguration = (hydrateWorkflowId: string): AgentBaseConfiguration => ({
  instructions: buildReinforcementSystemPrompt(DECISION_TREE_PROMPT_TOOLS),
  skill_ids: [],
  tools: [{ tool_ids: [...SANDBOX_FILE_TOOL_IDS, DECISION_TREE_SUBMIT_TOOL_ID] }],
  enable_elastic_capabilities: false,
  capabilities: DECISION_TREE_REINFORCEMENT_CAPABILITIES,
  connector_ids: [],
  // Hydration has to run inside this agent's own conversation: the sandbox workspace is
  // namespaced per conversation, and this agent runs in a different one than the investigator.
  workflow_ids: [hydrateWorkflowId],
});

/**
 * Builds the decision-tree reinforcement agent type. It runs after an investigation rather than
 * during one: the reinforce step hands it the investigator's round as conversation history, its
 * own beforeAgent hook materializes the stored trees into `/workspace/decision-trees`, and it
 * edits them with the sandbox file tools before `nightshift_submit_optimizer_result` validates
 * and persists the result. The learning tools are added per turn, on follow-up turns only.
 */
export interface DecisionTreeReinforcementAgentTypeOptions {
  getExternalWorkspaceFs?: AgentTypeDefinition['getExternalWorkspaceFs'];
}

export const getDecisionTreeReinforcementAgentType = (
  options: DecisionTreeReinforcementAgentTypeOptions = {}
): AgentTypeDefinition => ({
  id: NIGHTSHIFT_DECISION_TREE_REINFORCEMENT_AGENT_TYPE_ID,
  name: DECISION_TREE_REINFORCEMENT_AGENT_NAME,
  description: DECISION_TREE_REINFORCEMENT_AGENT_DESCRIPTION,
  avatar_icon: 'logoElastic',
  // The hydrate hook is the space's bound entry point, so the configuration is per space.
  baseConfiguration: async (ctx) =>
    getBaseConfiguration(
      getNightshiftBoundHookWorkflowId(
        NIGHTSHIFT_BOUND_DECISION_TREE_HYDRATE_WORKFLOW_ID,
        ctx.spaceId
      )
    ),
  ...(options.getExternalWorkspaceFs
    ? { getExternalWorkspaceFs: options.getExternalWorkspaceFs }
    : {}),
});

export const registerDecisionTreeReinforcementAgentType = (
  agentBuilder: AgentBuilderPluginSetup,
  options?: DecisionTreeReinforcementAgentTypeOptions
): void => {
  agentBuilder.agents.registerType(getDecisionTreeReinforcementAgentType(options));
};
