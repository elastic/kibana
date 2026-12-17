/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { GetSLOGlobalSettingsResponse } from '@kbn/slo-schema';
import { KbnInfoCallout } from '@kbn/ui-callout';
import moment from 'moment';
import React from 'react';
import type { SliIndexRoundingValue } from './to_global_settings_update';

interface Props {
  rounding: SliIndexRoundingValue['rounding'];
  schedule: GetSLOGlobalSettingsResponse['sliIndexRounding']['schedule'];
  onRefresh: () => void;
  isRefreshing: boolean;
}

// A saved rounding replaces the rounding of a segment not in effect yet, keeping its start.
const getPendingStart = (schedule: Props['schedule']): string | null => {
  const from = schedule?.at(-1)?.from ?? null;
  return from !== null && moment(from).valueOf() > Date.now() ? from : null;
};

export function SliRoundingSavedCallout({ rounding, schedule, onRefresh, isRefreshing }: Props) {
  const pendingStart = getPendingStart(schedule);

  return (
    <KbnInfoCallout
      data-test-subj="sloSliRoundingSavedCallout"
      title={
        pendingStart === null
          ? i18n.translate('xpack.slo.globalSettings.roundingSavedCallout.title', {
              defaultMessage:
                'The {rounding, select, monthly {monthly} weekly {weekly} other {daily}} rounding applies from the next UTC day',
              values: { rounding },
            })
          : i18n.translate('xpack.slo.globalSettings.roundingSavedCallout.pendingTitle', {
              defaultMessage:
                'The {rounding, select, monthly {monthly} weekly {weekly} other {daily}} rounding applies from {date} (UTC)',
              values: { rounding, date: moment.utc(pendingStart).format('LL') },
            })
      }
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
