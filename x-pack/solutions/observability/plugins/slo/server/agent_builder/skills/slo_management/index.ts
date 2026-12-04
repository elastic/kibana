/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { defineSkillType } from '@kbn/agent-builder-server/skills/type_definition';
import { SLO_TOOL_IDS } from '../../tools/tool_ids';
import description from './description.text';
import content from './skill.md.text';

export const SLO_MANAGEMENT_SKILL_ID = 'observability.slo-management';

export const sloManagementSkill = defineSkillType({
  id: SLO_MANAGEMENT_SKILL_ID,
  name: 'slo-management',
  basePath: 'skills/observability',
  description,
  content,
  getRegistryTools: () => SLO_TOOL_IDS,
});
