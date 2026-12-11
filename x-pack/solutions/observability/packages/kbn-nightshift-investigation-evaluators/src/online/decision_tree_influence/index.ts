/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { defineKnowledgeInfluenceJudge } from '../../utils/knowledge_influence';
import systemPromptText from './system_prompt.text';

export const createDecisionTreeInfluenceJudge = defineKnowledgeInfluenceJudge({
  kind: 'decision_tree',
  name: 'nightshift_decision_tree_influence',
  version: '1.0.0',
  description:
    'Reference-free: whether the Decision Trees an investigation opened changed the checks it ran or what it concluded, as opposed to only being opened, and which applicable checks it skipped.',
  systemPromptText,
  noun: 'Decision Trees',
  unit: { singular: 'tree', plural: 'trees' },
  toolName: 'score_decision_tree_influence',
  scoreNames: {
    steered: 'decision_trees_steered',
    steeredRatio: 'decision_trees_steered_ratio',
    influence: 'decision_tree_influence',
    missedInfluence: 'decision_tree_missed_influence',
  },
  notApplicableReason: 'no Decision Trees were opened',
});
