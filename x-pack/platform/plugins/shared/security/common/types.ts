/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AuthenticationProvider } from '@kbn/security-plugin-types-common';

export enum LogoutReason {
  SESSION_EXPIRED = 'SESSION_EXPIRED',
  SESSION_IDLE_TIMEOUT = 'SESSION_IDLE_TIMEOUT',
  SESSION_LIFESPAN_TIMEOUT = 'SESSION_LIFESPAN_TIMEOUT',
  CONCURRENCY_LIMIT = 'CONCURRENCY_LIMIT',
  AUTHENTICATION_ERROR = 'AUTHENTICATION_ERROR',
  LOGGED_OUT = 'LOGGED_OUT',
  UNAUTHENTICATED = 'UNAUTHENTICATED',
}

const SESSION_EXPIRED_LOGOUT_REASONS: ReadonlySet<string> = new Set<LogoutReason>([
  LogoutReason.SESSION_EXPIRED,
  LogoutReason.SESSION_IDLE_TIMEOUT,
  LogoutReason.SESSION_LIFESPAN_TIMEOUT,
]);

/**
 * Whether the logout reason says that the session expired. These reasons go to the logged out page
 * with the current URL instead of the custom logout URL, so the user can get back to where they were.
 */
export const isSessionExpiredLogoutReason = (reason: string | null): reason is LogoutReason =>
  reason !== null && SESSION_EXPIRED_LOGOUT_REASONS.has(reason);

/**
 * Whether the logout reason says why the session ended. The logged out page shows these reasons to
 * the user, so the client never replaces one of them with a generic reason.
 */
export const isSpecificLogoutReason = (reason: string | null): reason is LogoutReason =>
  isSessionExpiredLogoutReason(reason) || reason === LogoutReason.CONCURRENCY_LIMIT;

export interface SessionInfo {
  expiresInMs: number | null;
  canBeExtended: boolean;
  provider: AuthenticationProvider;
  expirationReason?: LogoutReason.SESSION_IDLE_TIMEOUT | LogoutReason.SESSION_LIFESPAN_TIMEOUT;
}

export interface SecurityCheckupState {
  displayAlert: boolean;
}
