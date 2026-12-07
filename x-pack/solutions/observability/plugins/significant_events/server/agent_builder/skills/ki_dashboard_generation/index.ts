/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { defineSkillType } from '@kbn/agent-builder-server/skills/type_definition';
import { SIGNIFICANT_EVENTS_KNOWLEDGE_INDICATORS_SEARCH_TOOL_ID } from '../../tools/register_tools';
import description from './description.text';
import content from './skill.md.text';

export const KI_DASHBOARD_GENERATION_SKILL_ID = 'ki-dashboard-generation' as const;

/**
 * Teaches the dashboard generation agent to read a source's knowledge indicators and lay them out
 * as dashboard panels. It brings only the KI search tool: building the panels is the `dashboards`
 * skill's job.
 */
export const kiDashboardGenerationSkill = defineSkillType({
  id: KI_DASHBOARD_GENERATION_SKILL_ID,
  name: 'ki-dashboard-generation',
  basePath: 'skills/platform/streams',
  hidden: true,
  excludeFromElasticCapabilities: true,
  description,
  content,
  getRegistryTools: () => [SIGNIFICANT_EVENTS_KNOWLEDGE_INDICATORS_SEARCH_TOOL_ID],
});
