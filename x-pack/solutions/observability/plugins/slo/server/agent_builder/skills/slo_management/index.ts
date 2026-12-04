/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { observabilitySloTools } from '@kbn/agent-builder-common/tools';
import { defineSkillType } from '@kbn/agent-builder-server/skills/type_definition';
import description from './description.text';
import content from './skill.md.text';

export const sloManagementSkill = defineSkillType({
  id: 'observability.slo-management',
  name: 'slo-management',
  basePath: 'skills/observability',
  description,
  content,
  getRegistryTools: () => Object.values(observabilitySloTools),
});
