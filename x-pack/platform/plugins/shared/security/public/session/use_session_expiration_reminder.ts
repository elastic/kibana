/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState } from 'react';

import type { SessionState } from './session_timeout';
import { SESSION_GRACE_PERIOD_MS } from '../../common/constants';

/**
 * Seconds before logout at which screen readers announce a reminder instead of every countdown tick.
 */
export const SESSION_EXPIRATION_REMINDERS_S = [60, 15] as const;

export type SessionExpirationReminder = (typeof SESSION_EXPIRATION_REMINDERS_S)[number];

/**
 * Returns when the session will be logged out, in epoch milliseconds, matching the logout timer in `SessionTimeout`.
 */
export const getLogoutAt = (state: SessionState | undefined): number | undefined => {
  if (!state?.expiresInMs) {
    return undefined;
  }

  const { lastExtensionTime, expiresInMs } = state;
  return lastExtensionTime + expiresInMs - SESSION_GRACE_PERIOD_MS;
};

/**
 * Returns the most recent reminder, in seconds before logout, that is due for the given session.
 */
export const useSessionExpirationReminder = (
  state: SessionState | undefined
): SessionExpirationReminder | undefined => {
  const [reminder, setReminder] = useState<SessionExpirationReminder>();
  const logoutAt = getLogoutAt(state);

  useEffect(() => {
    // A reminder that fired for an earlier logout time no longer applies.
    setReminder(undefined);

    if (logoutAt === undefined) {
      return;
    }

    // A reminder that is already due when the warning appears is skipped on purpose. The warning
    // itself is announced, and a second announcement right after it would talk over it.
    const timers = SESSION_EXPIRATION_REMINDERS_S.flatMap((seconds) => {
      const remindInMs = logoutAt - seconds * 1000 - Date.now();
      return remindInMs > 0 ? [window.setTimeout(() => setReminder(seconds), remindInMs)] : [];
    });

    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [logoutAt]);

  return reminder;
};

/**
 * Splits seconds before logout into the unit and count that screen reader announcements use.
 */
export const getTimeLeft = (seconds: number): { unit: 'minute' | 'second'; count: number } => {
  const roundedSeconds = Math.max(Math.round(seconds), 0);

  // Below two minutes, rounding to minutes would turn 90 seconds into "2 minutes", so we use
  // seconds there, except for the exact "1 minute" reminder.
  return roundedSeconds >= 120 || roundedSeconds === 60
    ? { unit: 'minute', count: Math.round(seconds / 60) }
    : { unit: 'second', count: roundedSeconds };
};
