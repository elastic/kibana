/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { defineKnowledgeInfluenceJudge } from '../../../utils/knowledge_influence';
import systemPromptText from './system_prompt.text';

export const createMemoryInfluenceJudge = defineKnowledgeInfluenceJudge({
  kind: 'memory',
  name: 'nightshift_memory_influence',
  version: '1.0.0',
  description:
    'Reference-free: whether the Semantic Memories an investigation opened changed what it checked or concluded, as opposed to only saying where to look, and what relevant content it left unused.',
  systemPromptText,
  noun: 'Semantic Memories',
  unit: { singular: 'memory', plural: 'memories' },
  toolName: 'score_memory_influence',
  scoreNames: {
    steered: 'memories_steered',
    steeredRatio: 'memories_steered_ratio',
    influence: 'memory_influence',
    missedInfluence: 'memory_missed_influence',
  },
  notApplicableReason: 'no Semantic Memories were opened',
});
