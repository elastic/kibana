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
} from '../../../../../common/mobile/freezes';

const percent = (share: number): string => `${Number((share * 100).toFixed(2))}%`;

export const ANR_RATE_TITLE = i18n.translate('xpack.digitalExperience.mobile.freezeRates.anrRate', {
  defaultMessage: 'User-perceived ANR rate',
});

export const ANR_RATE_DESCRIPTION = i18n.translate(
  'xpack.digitalExperience.mobile.freezeRates.anrRateDescription',
  {
    defaultMessage:
      "Share of the daily Android users with at least one user-perceived ANR, averaged over the days of the time range; over the whole range when it's shorter than two days. Google Play's bad behavior threshold is {threshold}. ANRs the user couldn't see, in a broadcast receiver or a service, aren't counted. Google Play computes its rate from every user of the app, so this one, from the users EDOT Android reports, won't match it exactly.",
    values: { threshold: percent(ANR_RATE_THRESHOLD) },
  }
);

export const DEVICE_ANR_RATE_DESCRIPTION = i18n.translate(
  'xpack.digitalExperience.mobile.freezeRates.deviceAnrRateDescription',
  {
    defaultMessage:
      "Share of the device model's Android users with at least one user-perceived ANR in the time range. Google Play's bad behavior threshold for a single phone model is {threshold}.",
    values: { threshold: percent(DEVICE_ANR_RATE_THRESHOLD) },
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

export const HANG_DURATIONS_DESCRIPTION = i18n.translate(
  'xpack.digitalExperience.mobile.freezeRates.hangDurationsDescription',
  {
    defaultMessage:
      'How long the main thread was blocked, for the hangs whose duration EDOT iOS reports. {note}',
    values: { note: HANG_THRESHOLD_NOTE },
  }
);
