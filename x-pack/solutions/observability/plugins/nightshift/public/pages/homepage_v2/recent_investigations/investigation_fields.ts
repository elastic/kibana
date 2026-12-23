/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';

/**
 * What to call an investigation: its title, or, while Agent Builder is still generating one, its
 * first subject's summary or alert rule name.
 */
export const getInvestigationDisplayTitle = (
  investigation: Pick<InvestigationSummary, 'title' | 'title_pending' | 'subjects'>
): string | undefined => {
  if (investigation.title && !investigation.title_pending) {
    return investigation.title;
  }
  const [subject] = investigation.subjects;
  return subject?.summary || subject?.snapshot?.rule_name || undefined;
};
