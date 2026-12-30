/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

export const getTableAriaLabel = (typeName: string) =>
  i18n.translate('xpack.entityInventoryApp.entityTable.ariaLabel', {
    defaultMessage: '{typeName} entities',
    values: { typeName },
  });

export const NO_VALUE_LABEL = i18n.translate('xpack.entityInventoryApp.entityTable.noValue', {
  defaultMessage: 'No value',
});

/** Visible placeholder for a metric cell without a value. */
export const METRIC_NOT_AVAILABLE_LABEL = i18n.translate(
  'xpack.entityInventoryApp.entityTable.metricNotAvailable',
  { defaultMessage: 'N/A' }
);

export const RESET_TO_DEFAULT_LABEL = i18n.translate(
  'xpack.entityInventoryApp.entityTable.resetToDefault',
  { defaultMessage: 'Reset to default' }
);

export const ALERTS_COLUMN_LABEL = i18n.translate(
  'xpack.entityInventoryApp.entityTable.alertsColumn',
  { defaultMessage: 'Alerts' }
);

export const getActiveAlertsBadgeLabel = (count: number) =>
  i18n.translate('xpack.entityInventoryApp.entityTable.activeAlertsBadge', {
    defaultMessage: '{count, plural, one {# active alert} other {# active alerts}}',
    values: { count },
  });

/** What screen readers hear for an alert count that could not be read. */
export const ALERT_COUNT_UNKNOWN_LABEL = i18n.translate(
  'xpack.entityInventoryApp.entityTable.alertCountUnknown',
  { defaultMessage: 'Unknown' }
);

export const ALERT_COUNTS_INCOMPLETE_TITLE = i18n.translate(
  'xpack.entityInventoryApp.entityTable.alertCountsIncompleteTitle',
  { defaultMessage: 'Active alert counts may be incomplete' }
);

export const ALERT_COUNTS_FAILED_TITLE = i18n.translate(
  'xpack.entityInventoryApp.entityTable.alertCountsFailedTitle',
  { defaultMessage: 'Active alert counts could not be loaded' }
);

export const ALERT_COUNTS_FAILED_TEXT = i18n.translate(
  'xpack.entityInventoryApp.entityTable.alertCountsFailedText',
  { defaultMessage: 'The list is shown without them. Refresh to try again.' }
);
