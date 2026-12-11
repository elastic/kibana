/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type {
  FailureRateView,
  SourceFailedView,
  SourceFailureStatusView,
} from '../../../services/unit_stats_client/types';
import { hasFailures } from '../destinations/destination_failures';

const CLASS_STATUS_CODES: readonly number[] = [401, 403, 429];

export const hasSourceFailures = ({ total }: SourceFailedView): boolean => hasFailures(total);

/** Only authentication and authorization failures mark the source on the Map. */
export const hasSourceAuthFailures = ({
  authentication,
  authorization,
}: SourceFailedView): boolean => hasFailures(authentication) || hasFailures(authorization);

const sumOrNull = (a: number | null, b: number | null): number | null =>
  a === null && b === null ? null : (a ?? 0) + (b ?? 0);

/** Authentication and authorization failures together, as one share of all requests. */
export const getSourceAuthFailure = ({
  authentication,
  authorization,
}: SourceFailedView): FailureRateView => {
  const percentage = sumOrNull(authentication.percentage, authorization.percentage);
  return {
    rate: sumOrNull(authentication.rate, authorization.rate),
    unit: authentication.unit,
    // Shares like 66.66666666666666 and 33.33333333333333 add up to 99.99999999999999, not 100.
    percentage: percentage === null ? null : Number(percentage.toPrecision(12)),
  };
};

export const getOtherFailureStatuses = ({
  breakdown,
}: SourceFailedView): SourceFailureStatusView[] =>
  breakdown.filter(({ statusCode }) => !CLASS_STATUS_CODES.includes(statusCode));

export type SourceFailureClassKey = 'Authentication' | 'Authorization' | 'Throttled';

export interface SourceFailureClass {
  key: SourceFailureClassKey;
  title: string;
  cause: string;
  failure: FailureRateView;
}

export const getSourceFailureClasses = (failed: SourceFailedView): SourceFailureClass[] => {
  const classes: SourceFailureClass[] = [
    {
      key: 'Authentication',
      title: i18n.translate('xpack.streams.unitStats.sourceFailures.authentication', {
        defaultMessage: 'Authentication',
      }),
      cause: i18n.translate('xpack.streams.unitStats.sourceFailures.authenticationCause', {
        defaultMessage: 'Credentials refused. Check the API key used by the sender.',
      }),
      failure: failed.authentication,
    },
    {
      key: 'Authorization',
      title: i18n.translate('xpack.streams.unitStats.sourceFailures.authorization', {
        defaultMessage: 'Authorization',
      }),
      cause: i18n.translate('xpack.streams.unitStats.sourceFailures.authorizationCause', {
        defaultMessage:
          "The API key isn't allowed to send to this source. Use a key generated for this source.",
      }),
      failure: failed.authorization,
    },
    {
      key: 'Throttled',
      title: i18n.translate('xpack.streams.unitStats.sourceFailures.throttled', {
        defaultMessage: 'Throttled',
      }),
      cause: i18n.translate('xpack.streams.unitStats.sourceFailures.throttledCause', {
        defaultMessage: 'Requests are being throttled. The sender should retry later.',
      }),
      failure: failed.throttled,
    },
  ];

  return classes.filter(({ failure }) => hasFailures(failure));
};

export const getSourceFailureRangeSubtitle = (): string =>
  i18n.translate('xpack.streams.unitStats.sourceFailures.subtitleSelectedRange', {
    defaultMessage: 'Of requests for the selected time range',
  });
