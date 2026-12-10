/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderPluginSetup } from '@kbn/agent-builder-server';
import type {
  AgentBaseConfiguration,
  AgentConfigContext,
  AgentTypeDefinition,
} from '@kbn/agent-builder-server/agents';
import { platformSignificantEventsTools } from '@kbn/agent-builder-common';
import type { AgentCapabilities } from '@kbn/agent-builder-common';
import type { Logger } from '@kbn/core/server';
import {
  SET_HYPOTHESES_TOOL_ID,
  SET_IMPACT_TOOL_ID,
} from '@kbn/agentic-investigations-plugin/common';
import {
  NIGHTSHIFT_BOUND_AGENT_OPTIMIZE_WORKFLOW_ID,
  NIGHTSHIFT_BOUND_SANDBOX_MATERIALIZE_WORKSPACE_WORKFLOW_ID,
  getNightshiftBoundHookWorkflowId,
} from '@kbn/workflows/managed';
import { PROPOSALS_CREATE_TOOL_ID } from '@kbn/proposals-common';
import { NIGHTSHIFT_INVESTIGATION_AGENT_ID } from '../../../common';
import instructions from './instructions/investigator.md.text';
import decisionTreesSection from './instructions/decision_trees.text';
// The reply rules live in their own file so a change to them runs the writeup eval on the PR.
import responseStyleSection from './instructions/response_style.md.text';
import { OWNERSHIP_REPORT_TOOL_ID } from '../../tools/ownership_report/tool';
import { OWNERSHIP_FIND_IN_GITHUB_TOOL_ID } from '../../tools/ownership_find_in_github/tool';
import { WIKI_WRITE_TOOL_ID } from '../../tools/wiki_write/tool';
import { OWNERSHIP_LOOKUP_TOOL_ID } from '../../tools/ownership_lookup/tool';
import { TIME_CONVERTER_TOOL_ID } from '../../tools/time_converter/tool';
import { SLACK_READ_TOOL_ID } from '../../tools/slack_read/tool';
import knowledgeWikiSection from './instructions/knowledge_wiki.text';
import semanticMemorySection from './instructions/semantic_memory.text';
import { SANDBOX_BASH_TOOL_ID } from '../../tools/sandbox_bash/tool';
import { SANDBOX_VIEW_FILE_TOOL_ID } from '../../tools/sandbox_bash/view_file_tool';
import { SANDBOX_STR_REPLACE_TOOL_ID } from '../../tools/sandbox_bash/str_replace_tool';
import { SANDBOX_WRITE_FILE_TOOL_ID } from '../../tools/sandbox_bash/write_file_tool';

export { NIGHTSHIFT_INVESTIGATION_AGENT_ID };
export const NIGHTSHIFT_INVESTIGATION_AGENT_TYPE_ID = 'platform.nightshift.investigation-type';

export const SANDBOX_TOOL_IDS = [
  SANDBOX_BASH_TOOL_ID,
  SANDBOX_VIEW_FILE_TOOL_ID,
  SANDBOX_STR_REPLACE_TOOL_ID,
  SANDBOX_WRITE_FILE_TOOL_ID,
] as const;

/**
 * Built-in Agent Builder features every Nightshift agent type turns off. The agents reach data
 * through the sandbox and their own tools, so the API tools (`describe_api`, `describe_api_type`,
 * `execute_api` and `discover_apis`) only add tool definitions. Agent Builder's `bash` runs in its
 * virtual filesystem, whose `/workspace` is not the sandbox's, so sandbox files read through it
 * come back as missing.
 */
export const NIGHTSHIFT_AGENT_CAPABILITIES: AgentCapabilities = {
  api_tools: { enabled: false },
  bash_tool: { enabled: false },
};

/** The agentic investigations tools earlier versions of the agent recorded findings with. */
export const INVESTIGATION_TOOL_IDS = [SET_IMPACT_TOOL_ID, SET_HYPOTHESES_TOOL_ID] as const;

export const INVESTIGATION_AGENT_NAME = 'Nightshift Investigator';
export const INVESTIGATION_AGENT_DESCRIPTION =
  'Answers an arbitrary investigation question by reasoning from cluster telemetry it queries ' +
  'inside a sandbox and, when Wiki is enabled, records what it learns in the nightshift Wiki.';

const fillContextInstructions = ({
  includeWiki,
  includeDecisionTrees,
  includeMemory,
}: {
  includeWiki: boolean;
  includeDecisionTrees: boolean;
  includeMemory: boolean;
}): string =>
  instructions
    .replace('{{response_style_section}}', responseStyleSection.trimEnd())
    .replace(
      '{{knowledge_wiki_section}}',
      includeWiki ? `\n${knowledgeWikiSection.trimEnd()}\n` : ''
    )
    .replace(
      '{{semantic_memory_section}}',
      includeMemory ? `\n${semanticMemorySection.trimEnd()}\n` : ''
    )
    .replace(
      '{{decision_trees_section}}',
      includeDecisionTrees ? `${decisionTreesSection.trimEnd()}\n` : ''
    );

export interface InvestigationAgentTypeOptions {
  sandboxEnabled: boolean;
  wikiEnabled: boolean;
  memoryEnabled?: boolean;
  decisionTreesEnabled?: boolean;
  /** Runs the post-execution optimize hook, so a round can change what later rounds read. */
  learningEnabled?: boolean;
  /** The agentic investigations plugin is enabled, so its tools are registered. */
  investigationToolsEnabled?: boolean;
  /** The proposals plugin is enabled, so `proposals.create` is registered. */
  proposalsEnabled?: boolean;
  /** Agent Builder skills the agent loads on demand, by id. */
  skillIds?: string[];
  /** DEMO ONLY: extra tool ids for one agent type, e.g. the assistant's automations tools. */
  extraToolIds?: string[];
  /** Resolves the space's custom context block, appended to the instructions on every run. */
  getCustomContextInstructions?: (ctx: AgentConfigContext) => Promise<string>;
  /**
   * Resolves connector ids this type inherits from another agent on every run. The assistant inherits the investigator's saved connectors so both
   * agents share the single allow list users edit on the investigator.
   */
  getInheritedConnectorIds?: (ctx: AgentConfigContext) => Promise<string[]>;
  logger?: Logger;
}

/**
 * The hook workflows the agent runs in a space. Every space runs them through the entry points
 * bound to its agent service account, installed by setup; a space without them cannot run
 * Nightshift at all.
 */
const hooksFor = (spaceId: string) => ({
  materializeWorkflowId: getNightshiftBoundHookWorkflowId(
    NIGHTSHIFT_BOUND_SANDBOX_MATERIALIZE_WORKSPACE_WORKFLOW_ID,
    spaceId
  ),
  optimizeWorkflowId: getNightshiftBoundHookWorkflowId(
    NIGHTSHIFT_BOUND_AGENT_OPTIMIZE_WORKFLOW_ID,
    spaceId
  ),
});

const appendCustomContext = async ({
  instructions: baseInstructions,
  ctx,
  getCustomContextInstructions,
  logger,
}: {
  instructions: string;
  ctx: AgentConfigContext;
  getCustomContextInstructions: (ctx: AgentConfigContext) => Promise<string>;
  logger?: Logger;
}): Promise<string> => {
  try {
    const customContext = await getCustomContextInstructions(ctx);
    return customContext ? `${baseInstructions.trimEnd()}\n\n${customContext}\n` : baseInstructions;
  } catch (error) {
    // Custom context only refines the prompt, so failing to read it must not block a run.
    logger?.warn(`Failed to load custom context for space "${ctx.spaceId}": ${error.message}`);
    return baseInstructions;
  }
};

const inheritConnectorIds = async ({
  connectorIds,
  ctx,
  getInheritedConnectorIds,
  logger,
}: {
  connectorIds: string[];
  ctx: AgentConfigContext;
  getInheritedConnectorIds: (ctx: AgentConfigContext) => Promise<string[]>;
  logger?: Logger;
}): Promise<string[]> => {
  try {
    return [...new Set([...connectorIds, ...(await getInheritedConnectorIds(ctx))])];
  } catch (error) {
    // Inherited connectors only widen the allow list, so failing to read them must not block a
    // run: the agent keeps the connectors from its own type.
    logger?.warn(
      `Failed to resolve inherited connectors for space "${ctx.spaceId}": ${error.message}`
    );
    return connectorIds;
  }
};

/** Options of the Nightshift agent types that share the investigator's tools and hooks. */
export type NightshiftAgentTypeOptions = Omit<
  InvestigationAgentTypeOptions,
  'decisionTreesEnabled'
>;

/**
 * Builds the configuration every Nightshift agent type shares: tools, connectors, the Wiki and
 * Memory hooks and the space's custom context. Only the instructions differ between types.
 * With `standalone`, the agent lists only its own tools, the significant event search tool and
 * the Slack read tool.
 * Agent Builder's own prompt and internal tools still apply to it, except the API tools and the
 * virtual filesystem `bash` tool, which `NIGHTSHIFT_AGENT_CAPABILITIES` turns off.
 */
export const buildNightshiftAgentConfiguration = ({
  instructions: agentInstructions,
  sandboxEnabled,
  wikiEnabled,
  memoryEnabled = false,
  decisionTreesEnabled = false,
  learningEnabled = true,
  investigationToolsEnabled,
  proposalsEnabled,
  standalone = false,
  skillIds = [],
  extraToolIds = [],
  getCustomContextInstructions,
  getInheritedConnectorIds,
  logger,
}: NightshiftAgentTypeOptions & {
  instructions: string;
  standalone?: boolean;
  /** Only the investigator passes this; the other agent types never hydrate or reinforce trees. */
  decisionTreesEnabled?: boolean;
}): AgentTypeDefinition['baseConfiguration'] => {
  // Trees do not require Wiki or Memory, so any one of the three attaches the combined workflows.
  const contextWorkflows = wikiEnabled || memoryEnabled || decisionTreesEnabled;
  const configurationFor = ({
    materializeWorkflowId,
    optimizeWorkflowId,
  }: ReturnType<typeof hooksFor>) =>
    ({
      instructions: agentInstructions,
      skill_ids: skillIds,
      tools: [
        {
          tool_ids: [
            ...(standalone
              ? [
                  ...(sandboxEnabled ? [...SANDBOX_TOOL_IDS] : []),
                  TIME_CONVERTER_TOOL_ID,
                  platformSignificantEventsTools.searchEvent,
                ]
              : [
                  ...(investigationToolsEnabled ? [...INVESTIGATION_TOOL_IDS] : []),
                  ...(proposalsEnabled ? [PROPOSALS_CREATE_TOOL_ID] : []),
                  ...(sandboxEnabled ? [...SANDBOX_TOOL_IDS] : []),
                ]),
            // No Slack auth type hands credentials to the sandbox, and the Elastic Slack app's
            // token never leaves the Relay, so the agent reads Slack through a tool.
            SLACK_READ_TOOL_ID,
            // Reports what the agent saw about teams and services. It can only suggest.
            OWNERSHIP_REPORT_TOOL_ID,
            // Looks for a service's owner in GitHub (repository, OWNERS.yaml, CODEOWNERS). Suggests only.
            OWNERSHIP_FIND_IN_GITHUB_TOOL_ID,
            // Where to look for a service or team: its owner, contacts and links. Read-only.
            OWNERSHIP_LOOKUP_TOOL_ID,
            // Creates or updates wiki pages with sources and evidence (same path scans use).
            WIKI_WRITE_TOOL_ID,
            ...extraToolIds,
          ],
        },
      ],
      enable_elastic_capabilities: false,
      capabilities: NIGHTSHIFT_AGENT_CAPABILITIES,
      connector_ids: [],
      ...(() => {
        // Decision trees are no longer a separate before-agent hook: they hydrate as a third
        // parallel branch of the combined materialize workflow, which already carries the
        // sandbox_id they need. The reinforcement agent keeps its own hydrate workflow because
        // it runs in a different conversation.
        const beforeAgentWorkflowIds =
          sandboxEnabled && contextWorkflows ? [materializeWorkflowId] : [];
        return beforeAgentWorkflowIds.length ? { workflow_ids: beforeAgentWorkflowIds } : {};
      })(),
      // One post-hook. Decision-tree reinforcement is the tail phase of the combined optimize
      // workflow, so listing the reinforce workflow here as well would reinforce every round
      // twice — two ai.agent runs, up to 900s each, writing the same trees.
      ...(contextWorkflows && learningEnabled
        ? { post_execution_workflow_ids: [optimizeWorkflowId] }
        : {}),
    }) satisfies AgentBaseConfiguration;

  // The hooks are per space, so the configuration always resolves per request.
  return async (ctx) => {
    const baseConfiguration = configurationFor(hooksFor(ctx.spaceId));
    const [resolvedInstructions, connectorIds] = await Promise.all([
      getCustomContextInstructions
        ? appendCustomContext({
            instructions: baseConfiguration.instructions,
            ctx,
            getCustomContextInstructions,
            logger,
          })
        : baseConfiguration.instructions,
      getInheritedConnectorIds
        ? inheritConnectorIds({
            connectorIds: baseConfiguration.connector_ids,
            ctx,
            getInheritedConnectorIds,
            logger,
          })
        : baseConfiguration.connector_ids,
    ]);
    return {
      ...baseConfiguration,
      instructions: resolvedInstructions,
      connector_ids: connectorIds,
    };
  };
};

/**
 * Builds the Nightshift investigation agent type. It works from the sandbox, so it carries a
 * standalone prompt and no Elastic data tools beyond the read-only significant event search.
 * Telemetry is reached through an Elasticsearch connector the user assigned, as described in
 * `/workspace/.connector-docs/elastic.md`.
 */
export const getInvestigationAgentType = ({
  decisionTreesEnabled = false,
  ...options
}: InvestigationAgentTypeOptions): AgentTypeDefinition => ({
  id: NIGHTSHIFT_INVESTIGATION_AGENT_TYPE_ID,
  name: INVESTIGATION_AGENT_NAME,
  description: INVESTIGATION_AGENT_DESCRIPTION,
  avatar_icon: 'logoElastic',
  baseConfiguration: buildNightshiftAgentConfiguration({
    ...options,
    decisionTreesEnabled,
    standalone: true,
    instructions: fillContextInstructions({
      includeWiki: options.sandboxEnabled && options.wikiEnabled,
      includeDecisionTrees: options.sandboxEnabled && decisionTreesEnabled,
      includeMemory: options.sandboxEnabled && (options.memoryEnabled ?? false),
    }),
  }),
});

export const registerInvestigationAgentType = (
  agentBuilder: AgentBuilderPluginSetup,
  options: InvestigationAgentTypeOptions
): void => {
  agentBuilder.agents.registerType(getInvestigationAgentType(options));
};
