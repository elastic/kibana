/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createKnowledgeInfluenceJudge } from '../knowledge_influence';
import systemPromptText from './system_prompt.text';

export const wikiPageInfluenceJudge = createKnowledgeInfluenceJudge({
  kind: 'wiki',
  name: 'nightshift_wiki_page_influence',
  description:
    'Reference-free: which of the Wiki pages an investigation read its final answer used, how they shaped the investigation, and how much more they could have.',
  systemPromptText,
  noun: 'Wiki pages',
  unit: { singular: 'page', plural: 'pages' },
  toolName: 'score_wiki_page_influence',
  scoreNames: {
    referenced: 'wiki_pages_referenced',
    referencedRatio: 'wiki_pages_referenced_ratio',
    influence: 'wiki_page_influence',
    missedInfluence: 'wiki_page_missed_influence',
  },
  notApplicableReason: 'no Wiki pages were read',
});
