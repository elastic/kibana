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
 * Seconds before logout at which screen reader users hear a reminder. The visible countdown
 * updates every second, but announcing every update is too much, so we only announce these.
 */
export const SESSION_EXPIRATION_REMINDERS_S = [60, 15] as const;

export type SessionExpirationReminder = (typeof SESSION_EXPIRATION_REMINDERS_S)[number];

/**
 * Returns the most recent reminder, in seconds before logout, that is due for the given session.
 */
export const useSessionExpirationReminder = (
  state: SessionState | undefined
): SessionExpirationReminder | undefined => {
  const [reminder, setReminder] = useState<SessionExpirationReminder>();

  // Matches the logout timer in `SessionTimeout`.
  const logoutAt = state?.expiresInMs
    ? state.lastExtensionTime + state.expiresInMs - SESSION_GRACE_PERIOD_MS
    : undefined;

  useEffect(() => {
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
export const getTimeLeft = (seconds: number): { unit: 'minute' | 'second'; count: number } =>
  seconds >= 60
    ? { unit: 'minute', count: Math.round(seconds / 60) }
    : { unit: 'second', count: Math.round(seconds) };
