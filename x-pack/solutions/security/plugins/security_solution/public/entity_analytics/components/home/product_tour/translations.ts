/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const BANNER_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.home.productTour.bannerTitle',
  { defaultMessage: 'Find what needs attention faster with Entity analytics' }
);

export const BANNER_TEXT = i18n.translate(
  'xpack.securitySolution.entityAnalytics.home.productTour.bannerText',
  {
    defaultMessage:
      'See which users, hosts, and services need attention, and why. Spot priority entities at a glance, explore entities resolved across your data sources, and generate AI briefs in one click. Take a short tour or dive right in.',
  }
);

export const BANNER_START_TOUR = i18n.translate(
  'xpack.securitySolution.entityAnalytics.home.productTour.bannerStartTour',
  { defaultMessage: 'Start tour' }
);

export const BANNER_VIEW_DOCS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.home.productTour.bannerViewDocs',
  { defaultMessage: 'View docs' }
);

export const BANNER_DISMISS = i18n.translate(
  'xpack.securitySolution.entityAnalytics.home.productTour.bannerDismiss',
  { defaultMessage: 'Dismiss' }
);

export const ATTENTION_STEP_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.home.productTour.attentionStepTitle',
  { defaultMessage: 'Start with what needs attention' }
);

export const ATTENTION_STEP_CONTENT = i18n.translate(
  'xpack.securitySolution.entityAnalytics.home.productTour.attentionStepContent',
  {
    defaultMessage:
      'Each card counts the entities that match one attention signal in the selected time range. Select a card to filter the table to those entities. Select it again to clear the filter.',
  }
);

export const AI_STEP_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.home.productTour.aiStepTitle',
  { defaultMessage: 'Get a head start with AI' }
);

export const AI_STEP_CONTENT = i18n.translate(
  'xpack.securitySolution.entityAnalytics.home.productTour.aiStepContent',
  {
    defaultMessage:
      'Select Hunt with AI to have the AI Agent suggest threat hunting leads: which entities to look at first, and why. Select Generate AI brief to get a summary of the current entity risk landscape and recommended next steps that you can share with your team or leadership.',
  }
);

export const ROWS_STEP_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.home.productTour.rowsStepTitle',
  { defaultMessage: 'Choose your level of detail' }
);

export const ROWS_STEP_CONTENT = i18n.translate(
  'xpack.securitySolution.entityAnalytics.home.productTour.rowsStepContent',
  {
    defaultMessage:
      'By default, each row is a resolved entity: one identity, resolved from its entity records across different sources. Expand a row to see its records nested underneath. To see every record on its own, select Individual records.',
  }
);

export const STEP_NEXT = i18n.translate(
  'xpack.securitySolution.entityAnalytics.home.productTour.next',
  { defaultMessage: 'Next' }
);

export const STEP_CLOSE_TOUR = i18n.translate(
  'xpack.securitySolution.entityAnalytics.home.productTour.closeTour',
  { defaultMessage: 'Close tour' }
);

export const STEP_FINISH_TOUR = i18n.translate(
  'xpack.securitySolution.entityAnalytics.home.productTour.finishTour',
  { defaultMessage: 'Finish tour' }
);
