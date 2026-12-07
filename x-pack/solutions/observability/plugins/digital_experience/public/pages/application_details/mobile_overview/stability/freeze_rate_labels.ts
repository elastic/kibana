/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import {
  ANR_RATE_THRESHOLD,
  DEVICE_ANR_RATE_THRESHOLD,
  FREEZE_REPORTS_LOOKBACK_MS,
  MIN_DAY_USERS,
  MIN_RANGE_SESSIONS,
  MIN_RANGE_USERS,
} from '../../../../../common/mobile/freezes';

const LOOKBACK_DAYS = FREEZE_REPORTS_LOOKBACK_MS / (24 * 60 * 60 * 1000);

export const ANR_RATE_TITLE = i18n.translate('xpack.digitalExperience.mobile.freezeRates.anrRate', {
  defaultMessage: 'User-perceived ANR rate',
});

export const ANR_RATE_DESCRIPTION = i18n.translate(
  'xpack.digitalExperience.mobile.freezeRates.anrRateDescription',
  {
    defaultMessage:
      "Share of the daily Android users with at least one user-perceived ANR, averaged over the days wholly in the time range with at least {minUsers} users; over the whole range when it's shorter than two days. Google Play's bad behavior threshold is {threshold, number, ::percent .##}. ANRs the user couldn't see, in a broadcast receiver or a service, aren't counted. Google Play computes its rate from every user of the app, so this one, from the users EDOT Android reports, won't match it exactly.",
    values: { threshold: ANR_RATE_THRESHOLD, minUsers: MIN_DAY_USERS },
  }
);

export const ANR_RATE_NOT_ENOUGH_DATA_TOOLTIP = i18n.translate(
  'xpack.digitalExperience.mobile.freezeRates.anrRateNotEnoughData',
  {
    defaultMessage:
      'The ANR rate needs a day wholly in the time range with at least {minUsers} Android users, or at least {minRangeUsers} Android users in a time range shorter than two days.',
    values: { minUsers: MIN_DAY_USERS, minRangeUsers: MIN_RANGE_USERS },
  }
);

export const DEVICE_ANR_RATE_DESCRIPTION = i18n.translate(
  'xpack.digitalExperience.mobile.freezeRates.deviceAnrRateDescription',
  {
    defaultMessage:
      "Share of the device model's daily Android users with at least one user-perceived ANR, averaged over the days wholly in the time range with at least {minUsers} of its users; over the whole range when it's shorter than two days. Google Play's bad behavior threshold for a single phone model is {threshold, number, ::percent .##}.",
    values: { threshold: DEVICE_ANR_RATE_THRESHOLD, minUsers: MIN_DAY_USERS },
  }
);

export const ANR_NOT_REPORTED = i18n.translate(
  'xpack.digitalExperience.mobile.freezeRates.anrNotReported',
  {
    defaultMessage:
      "EDOT Android hasn't reported an ANR for this application over the time range or the {days} days before its end, so its ANR rate isn't shown: its SDK version may not detect ANRs.",
    values: { days: LOOKBACK_DAYS },
  }
);

export const HANG_NOT_REPORTED = i18n.translate(
  'xpack.digitalExperience.mobile.freezeRates.hangNotReported',
  {
    defaultMessage:
      "EDOT iOS hasn't reported a hang for this application over the time range or the {days} days before its end, so its hang rates aren't shown: its SDK version may not detect hangs.",
    values: { days: LOOKBACK_DAYS },
  }
);

const HANG_THRESHOLD_NOTE = i18n.translate(
  'xpack.digitalExperience.mobile.freezeRates.hangThresholdNote',
  {
    defaultMessage:
      'EDOT iOS reports a hang once the main thread is blocked for longer than its hang threshold, which the app configures: a lower threshold reports more, shorter hangs.',
  }
);

export const HANG_USERS_TITLE = i18n.translate(
  'xpack.digitalExperience.mobile.freezeRates.hangUsers',
  { defaultMessage: 'iOS users with a hang' }
);

export const HANG_USERS_DESCRIPTION = i18n.translate(
  'xpack.digitalExperience.mobile.freezeRates.hangUsersDescription',
  {
    defaultMessage: 'Share of the iOS users with at least one hang in the time range. {note}',
    values: { note: HANG_THRESHOLD_NOTE },
  }
);

export const HANG_SESSIONS_TITLE = i18n.translate(
  'xpack.digitalExperience.mobile.freezeRates.hangSessions',
  { defaultMessage: 'iOS sessions with a hang' }
);

export const HANG_SESSIONS_DESCRIPTION = i18n.translate(
  'xpack.digitalExperience.mobile.freezeRates.hangSessionsDescription',
  {
    defaultMessage: 'Share of the iOS sessions with at least one hang in the time range. {note}',
    values: { note: HANG_THRESHOLD_NOTE },
  }
);

export const HANG_USERS_NOT_ENOUGH_DATA_TOOLTIP = i18n.translate(
  'xpack.digitalExperience.mobile.freezeRates.hangUsersNotEnoughData',
  {
    defaultMessage: 'This rate needs at least {minUsers} iOS users in the time range.',
    values: { minUsers: MIN_RANGE_USERS },
  }
);

export const HANG_SESSIONS_NOT_ENOUGH_DATA_TOOLTIP = i18n.translate(
  'xpack.digitalExperience.mobile.freezeRates.hangSessionsNotEnoughData',
  {
    defaultMessage: 'This rate needs at least {minSessions} iOS sessions in the time range.',
    values: { minSessions: MIN_RANGE_SESSIONS },
  }
);

export const HANG_DURATIONS_DESCRIPTION = i18n.translate(
  'xpack.digitalExperience.mobile.freezeRates.hangDurationsDescription',
  {
    defaultMessage:
      'How long the main thread was blocked, for the hangs whose duration EDOT iOS reports. {note}',
    values: { note: HANG_THRESHOLD_NOTE },
  }
);
