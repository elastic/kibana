/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

const ID = 'xpack.securitySolution.entityAnalytics.aiSecurity.needsAttention';

export const TITLE = i18n.translate(`${ID}.title`, { defaultMessage: 'Needs attention' });
export const ALERT = i18n.translate(`${ID}.alert`, { defaultMessage: 'Alert' });
export const POLICY_FINDING = i18n.translate(`${ID}.policyFinding`, {
  defaultMessage: 'Policy finding',
});
export const ALERT_COUNT = (count: number): string =>
  i18n.translate(`${ID}.alertCount`, {
    defaultMessage: '{count, plural, one {# alert} other {# alerts}}',
    values: { count },
  });
export const FINDING_COUNT = (count: number): string =>
  i18n.translate(`${ID}.findingCount`, {
    defaultMessage: '{count, plural, one {# policy finding} other {# policy findings}}',
    values: { count },
  });
export const SHOW_MORE = (count: number): string =>
  i18n.translate(`${ID}.showMore`, {
    defaultMessage: 'Show {count} more',
    values: { count },
  });
export const SHOW_FEWER = i18n.translate(`${ID}.showFewer`, { defaultMessage: 'Show fewer' });
