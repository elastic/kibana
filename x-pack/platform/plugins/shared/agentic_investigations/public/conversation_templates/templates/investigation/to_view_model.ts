/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigationSummary } from '../../../../common';
import { NEW_INVESTIGATION_TITLE } from './translations';

/**
 * The investigation's title, or while Agent Builder has not generated it yet (it does on the
 * first round), the first alert's rule name, or else a generic "New investigation".
 */
export const getInvestigationDisplayTitle = ({
  title,
  title_pending: titlePending,
  subjects,
}: Pick<InvestigationSummary, 'title' | 'title_pending' | 'subjects'>): string => {
  if (!titlePending) {
    return title;
  }
  const [first] = subjects;
  // A question (manual or Slack), an alert's summary or its ID would read as a long or opaque
  // interim headline that Agent Builder's title soon replaces, so only a rule name stands in.
  const ruleName = first?.type === 'alert' ? first.snapshot?.rule_name : undefined;
  return ruleName ?? NEW_INVESTIGATION_TITLE;
};
