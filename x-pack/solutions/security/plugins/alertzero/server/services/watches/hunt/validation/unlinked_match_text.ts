/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HuntUnlinkedMatchValidation } from '@kbn/alertzero-common';

type MatchCheck = Pick<HuntUnlinkedMatchValidation, 'outcome' | 'severity' | 'reason_code'>;

const CHECK_SENTENCES: Record<MatchCheck['reason_code'], string> = {
  attack: 'The model read the rows as consistent with attack activity.',
  read_as_routine: 'The model read the rows as routine activity, and a person still has to look.',
  inconclusive: 'The model could not tell from the rows whether this is attack activity.',
  row_limit: 'More rows matched than the model check reads, so the check cannot settle it.',
  check_failed: 'The model check of the rows failed.',
  not_validated: 'The hunt ran out of time before the model checked the rows.',
};

/** "Suspected hit, critical" or "Needs review, low"; a match nobody checked reads "Needs review". */
export const matchOutcomeLabel = (check?: MatchCheck): string => {
  if (check === undefined) return 'Needs review';
  return `${check.outcome === 'suspected' ? 'Suspected hit' : 'Needs review'}, ${check.severity}`;
};

/** The coverage gap text for a match nothing ties to the report, with its outcome and never the model's reason. */
export const unlinkedMatchGapDetail = ({
  techniqueId,
  rowCount,
  rowLimitReached,
  validation,
}: {
  techniqueId: string;
  rowCount: number;
  rowLimitReached?: boolean;
  validation?: MatchCheck;
}): string =>
  `${matchOutcomeLabel(validation)}: the query for ${techniqueId} matched ` +
  `${rowLimitReached ? 'at least ' : ''}${rowCount} row${rowCount === 1 ? '' : 's'} ` +
  `in the hunt window. It filters on no extracted indicator and no matching row is on ` +
  `a host or user where IOC Hunt matched an indicator, so nothing ties them to this ` +
  `report. ${
    validation ? `${CHECK_SENTENCES[validation.reason_code]} ` : ''
  }A review item opens for them if a run that retires the report finds them.`;
