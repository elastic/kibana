/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RegisteredEvaluatorDefinition } from '@kbn/evals-plugin/server';
import type { InvestigationEvidenceReaders } from '../../../utils/evidence_readers';

export const createWikiPagesReadJudge = (
  collectWikiPageReads: InvestigationEvidenceReaders['collectWikiPageReads']
): RegisteredEvaluatorDefinition => ({
  name: 'nightshift_wiki_pages_read',
  version: '1.0.0',
  kind: 'code',
  direction: 'maximize',
  description:
    'Reference-free: how many distinct Wiki pages the investigator opened. Failed reads and the index do not count.',
  async evaluate({ round }) {
    const pages = collectWikiPageReads(round);
    return {
      scores: [
        {
          name: 'wiki_pages_read',
          score: pages.length,
          label: `${pages.length} pages`,
          explanation: 'Number of distinct pages the agent read',
          metadata: { page_ids: pages.map(({ id }) => id) },
        },
      ],
    };
  },
});
