/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const ATTENTION = i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.attention', {
  defaultMessage: 'Needs attention',
});
export const SESSIONS = i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.sessions', {
  defaultMessage: 'Sessions',
});
export const VIEW_ACTIVITY = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.viewActivity',
  { defaultMessage: 'View in Activity' }
);
export const EMPTY = i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.empty', {
  defaultMessage: 'No sessions in this window.',
});
export const PARTIAL = i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.partial', {
  defaultMessage: 'Some source records could not be read. Results and counts may be incomplete.',
});
export const ERROR = i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.error', {
  defaultMessage: 'The sessions could not be loaded.',
});
export const ALERT = i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.alert', {
  defaultMessage: 'Security alert',
});
export const FINDING = i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.finding', {
  defaultMessage: 'Policy finding',
});
export const UNKNOWN_RULE = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiAsset.unknownRule',
  { defaultMessage: 'Unnamed rule' }
);
export const NO_MACHINE = i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.noMachine', {
  defaultMessage: 'Machine not recorded',
});
export const ALERT_COUNT = (count: number): string =>
  i18n.translate('xpack.securitySolution.flyout.entity.aiAsset.alertCount', {
    defaultMessage: '{count, plural, one {# alert} other {# alerts}}',
    values: { count },
  });
