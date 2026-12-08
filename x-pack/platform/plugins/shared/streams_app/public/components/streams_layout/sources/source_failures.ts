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

/** The statuses that have a class of their own: authentication, authorization and throttled. */
const CLASS_STATUS_CODES: readonly number[] = [401, 403, 429];

/** How many other statuses the cause of the Other class names. */
const MAX_NAMED_OTHER_STATUSES = 3;

/** A difference of shares this small is rounding, not a failure. */
const ROUNDING_TOLERANCE = 1e-9;

/** Whether any request of the source failed, in a class or not. */
export const hasSourceFailures = ({ total }: SourceFailedView): boolean => hasFailures(total);

/**
 * `whole` minus `parts`, never below 0, and 0 when only rounding is left. `null` when `whole` is.
 */
const remainder = (whole: number | null, parts: Array<number | null>): number | null => {
  if (whole === null) return null;

  const rest = whole - parts.reduce<number>((sum, part) => sum + (part ?? 0), 0);
  return rest > ROUNDING_TOLERANCE * Math.max(1, whole) ? rest : 0;
};

/** A client that closed the connection before the answer. A busy, healthy source has some too. */
const CLIENT_CLOSED_STATUS = 499;

/**
 * Whether the failed requests of a source mark it as failing on the Map: any failed request but a
 * client that closed the connection. Those still show in the popover and the flyout.
 */
export const shouldFlagSourceFailures = (failed: SourceFailedView): boolean => {
  const closed = failed.breakdown.find(({ statusCode }) => statusCode === CLIENT_CLOSED_STATUS);

  return hasFailures({
    ...failed.total,
    rate: remainder(failed.total.rate, [closed?.rate ?? null]),
    percentage: remainder(failed.total.percentage, [closed?.percentage ?? null]),
  });
};

/** The failed statuses that are in no class, highest rate first. */
export const getOtherFailureStatuses = ({
  breakdown,
}: SourceFailedView): SourceFailureStatusView[] =>
  breakdown.filter(({ statusCode }) => !CLASS_STATUS_CODES.includes(statusCode));

/** What failed outside the three classes, and its statuses. */
export const getOtherFailures = (
  failed: SourceFailedView
): FailureRateView & { statusCodes: number[] } => {
  const classes = [failed.authentication, failed.authorization, failed.throttled];

  return {
    rate: remainder(
      failed.total.rate,
      classes.map(({ rate }) => rate)
    ),
    unit: failed.total.unit,
    percentage: remainder(
      failed.total.percentage,
      classes.map(({ percentage }) => percentage)
    ),
    statusCodes: getOtherFailureStatuses(failed).map(({ statusCode }) => statusCode),
  };
};

export type SourceFailureClassKey = 'Authentication' | 'Authorization' | 'Throttled' | 'Other';

export interface SourceFailureClass {
  /** The name of the class in a test id. */
  key: SourceFailureClassKey;
  title: string;
  /** The likely cause, said to the user. */
  cause: string;
  failure: FailureRateView;
}

const getOtherCause = (statusCodes: number[]): string =>
  statusCodes.length > 0
    ? i18n.translate('xpack.streams.unitStats.sourceFailures.otherCause', {
        defaultMessage: 'Status {codes}',
        values: { codes: statusCodes.slice(0, MAX_NAMED_OTHER_STATUSES).join(' · ') },
      })
    : i18n.translate('xpack.streams.unitStats.sourceFailures.otherCauseUnknown', {
        defaultMessage: 'Requests failed for other reasons.',
      });

/** The failure classes of a source that have failures, in order, each with its name and cause. */
export const getSourceFailureClasses = (failed: SourceFailedView): SourceFailureClass[] => {
  const other = getOtherFailures(failed);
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
    {
      key: 'Other',
      title: i18n.translate('xpack.streams.unitStats.sourceFailures.other', {
        defaultMessage: 'Other',
      }),
      cause: getOtherCause(other.statusCodes),
      failure: other,
    },
  ];

  return classes.filter(({ failure }) => hasFailures(failure));
};

/**
 * What the figures of the Map are a share of, and for how long: `Of requests in the last 15
 * minutes`.
 */
export const getSourceFailureSubtitle = (minutes: number): string =>
  i18n.translate('xpack.streams.unitStats.sourceFailures.subtitleLastMinutes', {
    defaultMessage: 'Of requests in the last {minutes, plural, one {minute} other {# minutes}}',
    values: { minutes },
  });

/** The same for the flyout, which covers the range of the time picker. */
export const getSourceFailureRangeSubtitle = (): string =>
  i18n.translate('xpack.streams.unitStats.sourceFailures.subtitleSelectedRange', {
    defaultMessage: 'Of requests for the selected time range',
  });
