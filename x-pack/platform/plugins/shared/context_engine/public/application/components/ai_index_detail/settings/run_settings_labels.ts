/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { BudgetTier, ManagedAutomationKind } from '../../../../../common/run_settings_model';

export const tierLabels: Record<BudgetTier, string> = {
  light: i18n.translate('xpack.contextEngine.runSettings.tier.light', { defaultMessage: 'Light' }),
  normal: i18n.translate('xpack.contextEngine.runSettings.tier.normal', {
    defaultMessage: 'Normal',
  }),
  heavy: i18n.translate('xpack.contextEngine.runSettings.tier.heavy', { defaultMessage: 'Heavy' }),
};

export const customLabel = i18n.translate('xpack.contextEngine.runSettings.tier.custom', {
  defaultMessage: 'Custom',
});

/** The name a managed automation goes by in the UI. */
export const managedAutomationLabels: Record<ManagedAutomationKind, string> = {
  dreaming: i18n.translate('xpack.contextEngine.runSettings.automation.dreaming', {
    defaultMessage: 'Dreaming (session memories)',
  }),
  transcript_dreaming: i18n.translate('xpack.contextEngine.runSettings.automation.transcript', {
    defaultMessage: 'Transcript dreaming',
  }),
  relationships: i18n.translate('xpack.contextEngine.runSettings.automation.relationships', {
    defaultMessage: 'Relationships',
  }),
  tidy_up: i18n.translate('xpack.contextEngine.runSettings.automation.tidyUp', {
    defaultMessage: 'Tidy up (maintenance)',
  }),
  feedback_analysis: i18n.translate('xpack.contextEngine.runSettings.automation.feedback', {
    defaultMessage: 'Feedback analysis',
  }),
};

/** The intervals the Customize settings and Change schedule offer. */
export const INTERVAL_CHOICES: readonly string[] = ['1h', '3h', '6h', '12h', '24h', '48h', '7d'];
