/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { internalTools, ToolType } from '@kbn/agent-builder-common';
import {
  createDynamicToolsResult,
  createErrorResult,
  createOtherResult,
} from '@kbn/agent-builder-server';
import type {
  AgentBuilderAnalytics,
  AgentBuilderTracking,
  InternalBuiltinToolDefinition,
} from '@kbn/agent-builder-server';
import { loadSkillTools, type LoadSkillToolsResult } from '../../../skills/load_skill_tools';
import { resolveSkill } from '../../../skills/utils';
import {
  getSkillAbsolutePath,
  getSkillReferencedContentAbsolutePath,
} from '../../runner/store/volumes/skills/utils';

const schema = z.object({
  skill: z.string().describe('The skill name or path'),
});

const skillParamDescription = `The 'skill' parameter accepts the skill name, the full path of the skill's folder, or the full path of the skill's SKILL.md file.`;

const description = `Load a skill.

Returns the skill content, its referenced files, and the tools the skill makes available.
Loading a skill also registers its specialized tools so you can use them in subsequent calls: a 'dynamic_tools' result carries their definitions.

${skillParamDescription}`;

export const createLoadSkillTool = ({
  analyticsService,
  trackingService,
}: {
  analyticsService?: AgentBuilderAnalytics;
  trackingService?: AgentBuilderTracking;
} = {}): InternalBuiltinToolDefinition<typeof schema> => ({
  id: internalTools.loadSkill,
  description,
  type: ToolType.builtin,
  schema,
  tags: ['skills'],
  // greater limit for skill content
  maxResultTokens: 100_000,
  handler: async ({ skill: skillInput }, ctx) => {
    const { skills, skillsStore, toolProvider, toolManager, request, logger, runContext } = ctx;

    const allSkills = await skills.list({ includePlugins: true, includeHidden: true });
    const resolution = resolveSkill(skillInput, allSkills);

    if ('error' in resolution) {
      return { results: [createErrorResult(resolution.error)] };
    }

    const skill = resolution.match;

    if (!skillsStore.has(skill.id)) {
      return {
        results: [
          createErrorResult(
            `Skill '${skill.name}' is not available for this agent. Only skills configured for this agent can be loaded.`
          ),
        ],
      };
    }

    let loaded: LoadSkillToolsResult;
    try {
      loaded = await loadSkillTools({
        skill,
        skillsService: skills,
        toolProvider,
        request,
        toolManager,
        logger,
        runContext,
        analyticsService,
        trackingService,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        results: [createErrorResult(`Failed to load skill '${skill.name}': ${message}`)],
      };
    }

    return {
      results: [
        createOtherResult({
          skill: {
            id: skill.id,
            name: skill.name,
            path: getSkillAbsolutePath({ skill }),
          },
          content: skill.content,
          referenced_files: (skill.referencedContent ?? []).map((rc) => ({
            name: rc.name,
            path: getSkillReferencedContentAbsolutePath({ skill, referencedContent: rc }),
          })),
        }),
        ...(loaded.dynamicTools.length > 0 ? [createDynamicToolsResult(loaded.dynamicTools)] : []),
      ],
    };
  },
});
