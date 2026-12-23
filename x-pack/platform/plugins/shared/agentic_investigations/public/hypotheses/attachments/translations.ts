/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type {
  HypothesisCheckOutcome,
  HypothesisStatus,
} from '../../../common/hypotheses/hypotheses';

export const HYPOTHESES_LABEL = i18n.translate(
  'xpack.agenticInvestigations.hypotheses.attachments.label',
  { defaultMessage: 'Hypotheses' }
);

export const HYPOTHESIS_STATUS_LABELS: Record<HypothesisStatus, string> = {
  investigating: i18n.translate('xpack.agenticInvestigations.hypotheses.status.investigating', {
    defaultMessage: 'Investigating',
  }),
  dismissed: i18n.translate('xpack.agenticInvestigations.hypotheses.status.dismissed', {
    defaultMessage: 'Dismissed',
  }),
  confirmed: i18n.translate('xpack.agenticInvestigations.hypotheses.status.confirmed', {
    defaultMessage: 'Confirmed',
  }),
};

/** What the confidence means, the same on every card: "90% likely the cause". */
export const likelyCauseLabel = (confidence: number): string =>
  i18n.translate('xpack.agenticInvestigations.hypotheses.likelyCause', {
    defaultMessage: '{confidence}% likely the cause',
    values: { confidence: Math.round(confidence * 100) },
  });

export const HYPOTHESIS_SECTION_LABELS = {
  why: i18n.translate('xpack.agenticInvestigations.hypotheses.section.why', {
    defaultMessage: 'Why',
  }),
  data: i18n.translate('xpack.agenticInvestigations.hypotheses.section.data', {
    defaultMessage: 'What the data shows',
  }),
  checks: i18n.translate('xpack.agenticInvestigations.hypotheses.section.checks', {
    defaultMessage: 'How it was tested',
  }),
  blindSpots: i18n.translate('xpack.agenticInvestigations.hypotheses.section.blindSpots', {
    defaultMessage: 'Blind spots',
  }),
};

export const HYPOTHESIS_CHECK_OUTCOME_LABELS: Record<HypothesisCheckOutcome, string> = {
  supports: i18n.translate('xpack.agenticInvestigations.hypotheses.checkOutcome.supports', {
    defaultMessage: 'Supports the hypothesis',
  }),
  contradicts: i18n.translate('xpack.agenticInvestigations.hypotheses.checkOutcome.contradicts', {
    defaultMessage: 'Contradicts the hypothesis',
  }),
  inconclusive: i18n.translate('xpack.agenticInvestigations.hypotheses.checkOutcome.inconclusive', {
    defaultMessage: 'Inconclusive',
  }),
  not_tested: i18n.translate('xpack.agenticInvestigations.hypotheses.checkOutcome.notTested', {
    defaultMessage: 'Not tested',
  }),
};

export const BLIND_SPOT_LABEL = i18n.translate('xpack.agenticInvestigations.hypotheses.blindSpot', {
  defaultMessage: 'Blind spot',
});
