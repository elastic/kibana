/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiFlexGroup,
  EuiIcon,
  EuiLiveAnnouncer,
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
} from '@elastic/eui';
import type { FunctionComponent } from 'react';
import React, { useEffect, useRef, useState } from 'react';
import useAsyncFn from 'react-use/lib/useAsyncFn';
import useObservable from 'react-use/lib/useObservable';
import type { Observable } from 'rxjs';

import { i18n } from '@kbn/i18n';
import { FormattedMessage, FormattedRelativeTime } from '@kbn/i18n-react';
import { toMountPoint } from '@kbn/react-kibana-mount';

import type { SessionState } from './session_timeout';
import {
  getLogoutAt,
  getTimeLeft,
  useSessionExpirationReminder,
} from './use_session_expiration_reminder';
import type { StartServices } from '..';
import { SESSION_GRACE_PERIOD_MS } from '../../common/constants';

/**
 * Delay before the opening announcement. VoiceOver drops a live region update that lands while it
 * reads the newly focused button, so we wait for the focus change first, as core does for toasts.
 */
const OPENING_ANNOUNCEMENT_DELAY_MS = 500;

/**
 * Returns the seconds before logout to announce, or `undefined` while there is nothing to announce.
 */
const useSessionExpirationAnnouncement = (state: SessionState | undefined): number | undefined => {
  const [secondsLeft, setSecondsLeft] = useState<number>();
  const reminder = useSessionExpirationReminder(state);

  // Read at announcement time, so later session state updates (e.g. a refresh broadcast from
  // another tab) do not announce the warning again.
  const logoutAtRef = useRef(getLogoutAt(state));
  logoutAtRef.current = getLogoutAt(state);

  // Announces the warning when the modal opens, and again whenever the tab becomes visible, since
  // screen readers ignore announcements in a hidden tab.
  useEffect(() => {
    let timer: number | undefined;

    const scheduleAnnouncement = () => {
      window.clearTimeout(timer);
      setSecondsLeft(undefined);

      if (document.visibilityState === 'hidden') {
        return;
      }

      timer = window.setTimeout(() => {
        const logoutAt = logoutAtRef.current;
        if (logoutAt !== undefined) {
          setSecondsLeft((logoutAt - Date.now()) / 1000);
        }
      }, OPENING_ANNOUNCEMENT_DELAY_MS);
    };

    scheduleAnnouncement();
    document.addEventListener('visibilitychange', scheduleAnnouncement);

    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', scheduleAnnouncement);
    };
  }, []);

  useEffect(() => {
    if (reminder) {
      setSecondsLeft(reminder);
    }
  }, [reminder]);

  return secondsLeft;
};

export interface SessionExpirationModalProps {
  sessionState$: Observable<SessionState>;
  onExtend: () => Promise<any>;
  onClose: () => void;
}

export const SessionExpirationModal: FunctionComponent<SessionExpirationModalProps> = ({
  sessionState$,
  onExtend,
  onClose,
}) => {
  const state = useObservable(sessionState$);
  const [{ loading }, extend] = useAsyncFn(onExtend);
  const announcedSecondsLeft = useSessionExpirationAnnouncement(state);

  if (!state || !state.expiresInMs) {
    return null;
  }

  const timeoutSeconds = Math.max(state.expiresInMs - SESSION_GRACE_PERIOD_MS, 0) / 1000;
  const extendButtonLabel = i18n.translate('xpack.security.sessionExpirationModal.extendButton', {
    defaultMessage: 'Stay logged in',
  });
  const announcement =
    announcedSecondsLeft === undefined ? undefined : getTimeLeft(announcedSecondsLeft);

  return (
    <EuiModal
      onClose={onClose}
      initialFocus="[data-test-subj=session-expiration-extend-button]"
      aria-labelledby="session-expiration-modal-title"
    >
      <EuiModalHeader>
        <EuiModalHeaderTitle id="session-expiration-modal-title">
          <EuiIcon
            type="clock"
            color="warning"
            size="l"
            style={{ marginRight: 8 }}
            aria-hidden={true}
          />
          {i18n.translate('xpack.security.sessionExpirationModal.title', {
            defaultMessage: 'Session timeout',
          })}
        </EuiModalHeaderTitle>
      </EuiModalHeader>

      <EuiModalBody>
        <FormattedMessage
          id="xpack.security.sessionExpirationModal.body"
          defaultMessage="You will be logged out {timeout}. Please save your work and log in again."
          values={{
            timeout: <FormattedRelativeTime value={timeoutSeconds} updateIntervalInSeconds={1} />,
          }}
        />
        {/*
          Announces the warning when the modal opens, then the reminders. VoiceOver skips the
          modal's description and ignores live regions outside an open modal, so it lives here.
        */}
        <EuiLiveAnnouncer
          clearAfterMs={10000}
          data-test-subj="session-expiration-modal-announcement"
        >
          {announcement
            ? i18n.translate('xpack.security.sessionExpirationModal.announcement', {
                defaultMessage:
                  'Session timeout. You will be logged out in {unit, select, minute {{count, plural, one {# minute} other {# minutes}}} other {{count, plural, one {# second} other {# seconds}}}}. Select "{extendButtonLabel}" to keep working.',
                values: { unit: announcement.unit, count: announcement.count, extendButtonLabel },
              })
            : ''}
        </EuiLiveAnnouncer>
      </EuiModalBody>

      <EuiModalFooter>
        <EuiFlexGroup justifyContent="flexEnd" gutterSize="s">
          <EuiButton
            color="primary"
            isLoading={loading}
            onClick={extend}
            data-test-subj="session-expiration-extend-button"
            autoFocus
          >
            {extendButtonLabel}
          </EuiButton>
        </EuiFlexGroup>
      </EuiModalFooter>
    </EuiModal>
  );
};

export const createSessionExpirationModal = (
  services: StartServices,
  sessionState$: Observable<SessionState>,
  onExtend: () => Promise<any>,
  onClose: () => void
) => {
  return toMountPoint(
    <SessionExpirationModal sessionState$={sessionState$} onExtend={onExtend} onClose={onClose} />,
    services
  );
};
