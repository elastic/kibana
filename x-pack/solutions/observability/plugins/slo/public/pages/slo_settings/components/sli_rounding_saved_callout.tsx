/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { KbnInfoCallout } from '@kbn/ui-callout';
import React from 'react';
import type { SliIndexRoundingValue } from './to_global_settings_update';

interface Props {
  rounding: SliIndexRoundingValue['rounding'];
  onRefresh: () => void;
  isRefreshing: boolean;
}

export function SliRoundingSavedCallout({ rounding, onRefresh, isRefreshing }: Props) {
  return (
    <KbnInfoCallout
      data-test-subj="sloSliRoundingSavedCallout"
      title={i18n.translate('xpack.slo.globalSettings.roundingSavedCallout.title', {
        defaultMessage:
          'The {rounding, select, monthly {monthly} weekly {weekly} other {daily}} rounding applies from the next UTC day (or the day after, when saved in the last 5 minutes before UTC midnight), or from the start of the scheduled segment',
        values: { rounding },
      })}
      text={i18n.translate('xpack.slo.globalSettings.roundingSavedCallout.text', {
        defaultMessage:
          'SLI data written from then on goes to {rounding, select, monthly {monthly} weekly {weekly} other {daily}} indices for every SLO. The schedule below updates once the background task has run, usually within a few minutes and at the latest within an hour.',
        values: { rounding },
      })}
      actionProps={{
        primary: {
          children: i18n.translate('xpack.slo.globalSettings.roundingSavedCallout.refresh', {
            defaultMessage: 'Refresh',
          }),
          onClick: onRefresh,
          isLoading: isRefreshing,
          'data-test-subj': 'sloSliRoundingRefreshButton',
        },
      }}
    />
  );
}
