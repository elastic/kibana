/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { Logger } from '@kbn/logging';
import { ToolOrigin } from '@kbn/agent-builder-common';
import { getAgentFromRunContext } from '@kbn/agent-builder-server';
import type {
  AgentBuilderAnalytics,
  AgentBuilderTracking,
  ToolProvider,
} from '@kbn/agent-builder-server';
import type { RunContext, SkillLoadLog, SkillsService } from '@kbn/agent-builder-server/runner';
import type { InternalSkillDefinition } from '@kbn/agent-builder-server/skills';
import { renderDynamicToolDefinition } from '@kbn/agent-builder-genai-utils/langchain';
import { pickTools } from '../execution/run_agent/utils/select_tools';
import { classifySkill } from '../../telemetry/utils';

export const MAX_SKILL_REGISTRY_TOOLS = 25;

export interface LoadSkillToolsParams {
  skill: InternalSkillDefinition;
  skillsService: SkillsService;
  toolProvider: ToolProvider;
  request: KibanaRequest;
  /** The run's log of skill loads, drained into `skill_loaded` timeline events. */
  skillLoads: SkillLoadLog;
  /** The tool call loading the skill: `load_skill`, or a read of its SKILL.md. */
  toolCallId: string;
  logger: Logger;
  runContext: RunContext;
  analyticsService?: AgentBuilderAnalytics;
  trackingService?: AgentBuilderTracking;
}

/**
 * Checks that a skill's inline + registry tools can be made available, records the load on the
 * run's log and emits SkillInvoked telemetry. Used by both the load_skill builtin tool and the
 * legacy load_skill_tools_after_read hook.
 *
 * The tools are not registered or described here: the run turns the recorded load into a
 * `skill_loaded` event, which registers them as dynamic tools and renders their definitions after
 * the tool call (see `SkillDynamicTools`). The load is recorded for a skill without tools too.
 *
 * Throws, recording nothing, if the skill exceeds MAX_SKILL_REGISTRY_TOOLS registry tools, misses
 * a tool it requires, or has a tool whose definition cannot be rendered.
 */
export const loadSkillTools = async ({
  skill,
  skillsService,
  toolProvider,
  request,
  skillLoads,
  toolCallId,
  logger,
  runContext,
  analyticsService,
  trackingService,
}: LoadSkillToolsParams): Promise<void> => {
  const inlineTools = (await skill.getInlineTools?.()) ?? [];
  const inlineExecutableTools = inlineTools.map((tool) => ({
    ...skillsService.convertSkillTool(tool),
    origin: ToolOrigin.inline,
  }));

  const registryToolIds = await skill.getRegistryTools();
  if (registryToolIds.length > MAX_SKILL_REGISTRY_TOOLS) {
    throw new Error(
      `Skill '${skill.id}' returned ${registryToolIds.length} registry tools, exceeding the ${MAX_SKILL_REGISTRY_TOOLS}-tool limit.`
    );
  }
  const registryExecutableTools =
    registryToolIds.length > 0
      ? (
          await pickTools({
            toolProvider,
            selection: [{ tool_ids: registryToolIds }],
            request,
          })
        ).map((tool) => ({ ...tool, origin: ToolOrigin.registry }))
      : [];

  // The registry checked the tools it saw; this call may resolve different ids, so check these too.
  if (skill.requiresAllRegistryTools) {
    const loadedIds = new Set(registryExecutableTools.map(({ id }) => id));
    const missing = registryToolIds.filter((id) => !loadedIds.has(id));
    if (missing.length > 0) {
      throw new Error(
        `Skill '${skill.id}' requires tools that are not available: ${missing.join(', ')}.`
      );
    }
  }

  const tools = [...inlineExecutableTools, ...registryExecutableTools];
  // Rendered before recording: a definition that fails to render fails the load, which must then
  // leave the run's skills as they were.
  await Promise.all(tools.map(renderDynamicToolDefinition));
  skillLoads.record({ skill_id: skill.id, tool_call_id: toolCallId });

  try {
    const agentContext = getAgentFromRunContext(runContext);
    const { origin, solution_area: solutionArea } = classifySkill(skill);
    analyticsService?.reportSkillInvoked({
      skillId: skill.id,
      origin,
      solutionArea,
      pluginId: skill.plugin_id,
      agentId: agentContext?.agentId,
      conversationId: agentContext?.conversationId,
      executionId: agentContext?.executionId,
      toolCount: inlineExecutableTools.length + registryExecutableTools.length,
    });
    trackingService?.trackSkillInvocation(origin);
  } catch (e) {
    logger.warn(`Failed to report SkillInvoked telemetry: ${e}`);
  }
};
