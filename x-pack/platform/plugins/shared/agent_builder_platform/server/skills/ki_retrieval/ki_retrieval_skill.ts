/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { defineSkillType } from '@kbn/agent-builder-server/skills/type_definition';
import { contextEngineAiIndexTools } from '@kbn/agent-builder-common/tools';
import { contextEngineSkillAvailability } from '../context_engine_skill_availability';
import content from './ki_retrieval.skill.md.text';

export const kiRetrievalSkill = defineSkillType({
  id: 'ki-retrieval',
  name: 'ki-retrieval',
  basePath: 'skills/platform/context-engine',
  availability: contextEngineSkillAvailability,
  // Granted at runtime by Agent Builder (`select_skills.ts`), never offered in the skill library.
  hidden: true,
  description:
    'Query AI Indices with ES|QL for what `recall` cannot do: count or group Knowledge Indicators, or filter them on exact field values such as type or tag. Also how to search AI Indices when you have no `recall` tool.',
  content,
  referencedContent: [],
  getRegistryTools: () => Object.values(contextEngineAiIndexTools),
});
