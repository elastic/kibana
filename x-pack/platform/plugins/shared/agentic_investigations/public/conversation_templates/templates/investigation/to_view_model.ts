/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigationSummary } from '../../../../common';
import { NEW_INVESTIGATION_TITLE } from './translations';

const MAX_QUESTION_TITLE_LENGTH = 100;

/**
 * The investigation's title, or while Agent Builder has not generated it yet (it does on the
 * first round), the first alert's rule name, or else a generic "New investigation". A run that
 * did not finish never gets a title, so a manual or Slack question stands in for it: the user
 * recognizes the investigation they wrote, and the question is not lost.
 */
export const getInvestigationDisplayTitle = ({
  title,
  title_pending: titlePending,
  subjects,
  last_run_status: lastRunStatus,
}: Pick<
  InvestigationSummary,
  'title' | 'title_pending' | 'subjects' | 'last_run_status'
>): string => {
  if (!titlePending) {
    return title;
  }
  const [first] = subjects;
  // A question (manual or Slack), an alert's summary or its ID would read as a long or opaque
  // interim headline that Agent Builder's title soon replaces, so only a rule name stands in
  // while the run works.
  const ruleName = first?.type === 'alert' ? first.snapshot?.rule_name : undefined;
  if (ruleName) {
    return ruleName;
  }
  const question = lastRunStatus && first?.type !== 'alert' ? first?.summary?.trim() : undefined;
  if (question) {
    return question.length > MAX_QUESTION_TITLE_LENGTH
      ? `${question.slice(0, MAX_QUESTION_TITLE_LENGTH).trimEnd()}…`
      : question;
  }
  return NEW_INVESTIGATION_TITLE;
};
