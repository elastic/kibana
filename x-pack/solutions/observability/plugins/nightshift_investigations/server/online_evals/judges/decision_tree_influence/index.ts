/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createKnowledgeInfluenceJudge } from '../knowledge_influence';
import systemPromptText from './system_prompt.text';

export const decisionTreeInfluenceJudge = createKnowledgeInfluenceJudge({
  kind: 'decision_tree',
  name: 'nightshift_decision_tree_influence',
  description:
    'Reference-free: which of the Decision Trees an investigation opened its final answer used, how they shaped the checks it ran, and how much more they could have.',
  systemPromptText,
  noun: 'Decision Trees',
  unit: { singular: 'tree', plural: 'trees' },
  toolName: 'score_decision_tree_influence',
  scoreNames: {
    referenced: 'decision_trees_referenced',
    referencedRatio: 'decision_trees_referenced_ratio',
    influence: 'decision_tree_influence',
    missedInfluence: 'decision_tree_missed_influence',
  },
  notApplicableReason: 'no Decision Trees were opened',
});
