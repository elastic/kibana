/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FunctionComponent } from 'react';
import React, { useEffect } from 'react';
import useObservable from 'react-use/lib/useObservable';
import type { Observable } from 'rxjs';

import type { NotificationsStart, ToastInput } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import { FormattedMessage, FormattedRelativeTime } from '@kbn/i18n-react';
import { toMountPoint } from '@kbn/react-kibana-mount';

import type { SessionState } from './session_timeout';
import { getTimeLeft, useSessionExpirationAnnouncement } from './use_session_expiration_reminder';
import type { StartServices } from '..';
import { SESSION_GRACE_PERIOD_MS } from '../../common/constants';

type NotifyScreenReader = NotificationsStart['screenReader']['notify'];

export interface SessionExpirationToastProps {
  sessionState$: Observable<SessionState>;
  notifyScreenReader: NotifyScreenReader;
}

export const SessionExpirationToast: FunctionComponent<SessionExpirationToastProps> = ({
  sessionState$,
  notifyScreenReader,
}) => {
  const state = useObservable(sessionState$);
  // Core announces the toast once when it appears, but not the countdown, so we only add the
  // reminders and the announcement when the tab becomes visible.
  const secondsLeft = useSessionExpirationAnnouncement(state, { announceOnOpen: false });

  useEffect(() => {
    if (secondsLeft === undefined) {
      return;
    }

    const { unit, count } = getTimeLeft(secondsLeft);
    notifyScreenReader(
      i18n.translate('xpack.security.sessionExpirationToast.reminder', {
        defaultMessage:
          'Session timeout. You will be logged out in {unit, select, minute {{count, plural, one {# minute} other {# minutes}}} other {{count, plural, one {# second} other {# seconds}}}}. Please save your work and log in again.',
        values: { unit, count },
      }),
      { key: 'sessionExpirationReminder' }
    );
  }, [notifyScreenReader, secondsLeft]);

  if (!state || !state.expiresInMs) {
    return null;
  }

  const timeoutSeconds = Math.max(state.expiresInMs - SESSION_GRACE_PERIOD_MS, 0) / 1000;

  const expirationWarning = (
    <FormattedMessage
      id="xpack.security.sessionExpirationToast.body"
      defaultMessage="You will be logged out {timeout}. Please save your work and log in again."
      values={{
        timeout: <FormattedRelativeTime value={timeoutSeconds} updateIntervalInSeconds={1} />,
      }}
    />
  );

  return expirationWarning;
};

export const createSessionExpirationToast = (
  services: StartServices,
  sessionState$: Observable<SessionState>,
  onClose: () => void,
  notifyScreenReader: NotifyScreenReader
): ToastInput => {
  return {
    color: 'warning',
    iconType: 'clock',
    title: i18n.translate('xpack.security.sessionExpirationToast.title', {
      defaultMessage: 'Session timeout',
    }),
    text: toMountPoint(
      <SessionExpirationToast
        sessionState$={sessionState$}
        notifyScreenReader={notifyScreenReader}
      />,
      services
    ),
    onClose,
    toastLifeTimeMs: 0x7fffffff, // Toast is hidden based on observable so using maximum possible timeout
  };
};
