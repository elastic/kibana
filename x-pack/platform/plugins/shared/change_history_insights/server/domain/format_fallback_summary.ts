/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { ChangeHistoryDocument } from '@kbn/change-history';

const humanizeAction = (action: string): string => {
  const words = action.replace(/_/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export const formatFallbackSummary = ({ event, metadata }: ChangeHistoryDocument): string => {
  if (event.reason) return event.reason;

  const restoredFrom = metadata?.restoredFrom;
  if (typeof restoredFrom === 'number') {
    return i18n.translate('xpack.changeHistoryInsights.changeSummary.restoredFrom', {
      defaultMessage: 'Restored from version {version}',
      values: { version: restoredFrom },
    });
  }

  const changeCount = metadata?.changeCount;
  if (typeof changeCount === 'number') {
    return i18n.translate('xpack.changeHistoryInsights.changeSummary.changeCount', {
      defaultMessage: '{count, plural, one {# change} other {# changes}}',
      values: { count: changeCount },
    });
  }

  return humanizeAction(event.action);
};
