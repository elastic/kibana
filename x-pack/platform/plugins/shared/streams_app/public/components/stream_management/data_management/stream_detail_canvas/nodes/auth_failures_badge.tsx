/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiToolTip } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  formatPercentage,
  formatRateParts,
} from '../../../../../services/unit_stats_client/format_stats';
import type { FailureRateView } from '../../../../../services/unit_stats_client/types';

export const AUTH_FAILURE_DANGER_THRESHOLD = 5;

/** Compares the share as the label shows it, so a warning never reads `5.0%`. */
export const getAuthFailureSeverity = (percentage: number | null): 'warning' | 'danger' =>
  percentage === null || Math.round(percentage * 10) / 10 >= AUTH_FAILURE_DANGER_THRESHOLD
    ? 'danger'
    : 'warning';

/** The share of a source's requests that failed auth, with the rate in its tooltip. */
export const AuthFailuresBadge = ({
  failure: { rate, percentage },
  dataTestSubj,
}: {
  failure: FailureRateView;
  dataTestSubj: string;
}) => {
  const label =
    percentage === null
      ? i18n.translate('xpack.streams.canvas.authFailuresBadge.labelWithoutShare', {
          defaultMessage: 'Auth failures',
        })
      : i18n.translate('xpack.streams.canvas.authFailuresBadge.label', {
          defaultMessage: '{percentage} Auth failures',
          values: { percentage: formatPercentage(percentage) },
        });
  const summary =
    percentage === null
      ? i18n.translate('xpack.streams.canvas.authFailuresBadge.tooltipWithoutShare', {
          defaultMessage: 'Requests failed authentication or authorization',
        })
      : i18n.translate('xpack.streams.canvas.authFailuresBadge.tooltipShare', {
          defaultMessage: '{percentage} of requests failed authentication or authorization',
          values: { percentage: formatPercentage(percentage) },
        });
  const tooltip =
    rate === null
      ? summary
      : i18n.translate('xpack.streams.canvas.authFailuresBadge.tooltip', {
          defaultMessage: '{summary} · {rate}',
          values: {
            summary,
            rate: i18n.translate('xpack.streams.canvas.authFailuresBadge.tooltipRate', {
              defaultMessage: '{rate} requests/s',
              values: { rate: formatRateParts(rate).value },
            }),
          },
        });

  return (
    <EuiToolTip position="top" content={tooltip}>
      <EuiBadge
        color={getAuthFailureSeverity(percentage)}
        tabIndex={0}
        data-test-subj={dataTestSubj}
      >
        {label}
      </EuiBadge>
    </EuiToolTip>
  );
};
