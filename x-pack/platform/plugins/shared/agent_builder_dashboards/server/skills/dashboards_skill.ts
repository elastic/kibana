/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { platformCoreTools } from '@kbn/agent-builder-common';
import type { SkillDefinition } from '@kbn/agent-builder-server/skills';
import { defineSkillType } from '@kbn/agent-builder-server/skills/type_definition';
import {
  getFdsDetectionGuidance,
  fdsDashboardOverrides,
  fdsReferencedContent,
} from '@kbn/agent-builder-visualizations-server';
import { DASHBOARDS_SKILL_ID } from '../../common';
import { generateDashboardTool, type GenerateDashboardToolDeps } from '../tools';
import { dashboardGeneration } from './generation_guidance';
import { kibanaRendering } from './rendering_guidance';

const DASHBOARDS_BASE_PATH = 'skills/platform/dashboard';

const fdsDetectionGuidance = getFdsDetectionGuidance({
  basePath: DASHBOARDS_BASE_PATH,
  skillName: DASHBOARDS_SKILL_ID,
});

export const createDashboardsSkill = (deps: GenerateDashboardToolDeps): SkillDefinition =>
  defineSkillType({
    id: DASHBOARDS_SKILL_ID,
    name: DASHBOARDS_SKILL_ID,
    basePath: DASHBOARDS_BASE_PATH,
    description:
      'Create, find, and update Kibana dashboards, including generating every panel and visualization on them. Use this for any request that involves a dashboard, even if it also asks for charts; do not also load visualization-creation.',
    content: `## When to Use This Skill

Use this skill when:
- A user asks to find, list, inspect, or modify existing Kibana dashboards.
- A user asks to create a dashboard from one or more visualizations.
- A user asks to update a dashboard created earlier in the conversation.
- A request involves dashboard metadata, markdown, panel, or section changes.

Do **not** use this skill when:
- The user asks for a standalone visualization and does not mention a dashboard context.
- The user needs help exploring data, fields, or query logic.

${dashboardGeneration.guidance}

${kibanaRendering.guidance}

${fdsDetectionGuidance}
${fdsDashboardOverrides}
`,
    referencedContent: [
      ...(dashboardGeneration.referencedContent ?? []),
      ...(kibanaRendering.referencedContent ?? []),
      ...fdsReferencedContent,
    ],
    getRegistryTools: () => [platformCoreTools.executeWorkflow, platformCoreTools.executeEsql],
    getInlineTools: () => [generateDashboardTool(deps)],
  });
