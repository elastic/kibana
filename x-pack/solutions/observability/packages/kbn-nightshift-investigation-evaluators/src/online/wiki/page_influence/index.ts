/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { defineKnowledgeInfluenceJudge } from '../../../utils/knowledge_influence';
import systemPromptText from './system_prompt.text';

export const createWikiPageInfluenceJudge = defineKnowledgeInfluenceJudge({
  kind: 'wiki',
  name: 'nightshift_wiki_page_influence',
  version: '2.0.0',
  description:
    'Reference-free: whether the Wiki pages an investigation opened changed what it checked or concluded, as opposed to only saying where to look, and what relevant content it left unused.',
  systemPromptText,
  noun: 'Wiki pages',
  unit: { singular: 'page', plural: 'pages' },
  toolName: 'score_wiki_page_influence',
  scoreNames: {
    steered: 'wiki_pages_steered',
    steeredRatio: 'wiki_pages_steered_ratio',
    influence: 'wiki_page_influence',
    missedInfluence: 'wiki_page_missed_influence',
  },
  notApplicableReason: 'no Wiki pages were read',
});
