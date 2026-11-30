/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createKnowledgeInfluenceJudge } from '../knowledge_influence';
import systemPromptText from './system_prompt.text';

export const memoryInfluenceJudge = createKnowledgeInfluenceJudge({
  kind: 'memory',
  name: 'nightshift_memory_influence',
  description:
    'Reference-free: which of the Semantic Memories an investigation opened its final answer used, how they shaped the investigation, and how much more they could have.',
  systemPromptText,
  noun: 'Semantic Memories',
  unit: { singular: 'memory', plural: 'memories' },
  toolName: 'score_memory_influence',
  scoreNames: {
    referenced: 'memories_referenced',
    referencedRatio: 'memories_referenced_ratio',
    influence: 'memory_influence',
    missedInfluence: 'memory_missed_influence',
  },
  notApplicableReason: 'no Semantic Memories were opened',
});
