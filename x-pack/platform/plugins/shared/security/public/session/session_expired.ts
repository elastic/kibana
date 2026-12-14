/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApplicationStart } from '@kbn/core/public';

import {
  LOGOUT_PROVIDER_QUERY_STRING_PARAMETER,
  LOGOUT_REASON_QUERY_STRING_PARAMETER,
  NEXT_URL_QUERY_STRING_PARAMETER,
} from '../../common/constants';
import { isSpecificLogoutReason, type LogoutReason } from '../../common/types';

const getNextParameter = () => {
  const { location } = window;
  const next = encodeURIComponent(`${location.pathname}${location.search}${location.hash}`);
  return `&${NEXT_URL_QUERY_STRING_PARAMETER}=${next}`;
};

const getProviderParameter = (tenant: string) => {
  const key = `${tenant}/session_provider`;
  const providerName = sessionStorage.getItem(key);
  return providerName
    ? `&${LOGOUT_PROVIDER_QUERY_STRING_PARAMETER}=${encodeURIComponent(providerName)}`
    : '';
};

/**
 * How long a redirect counts as in progress. A `beforeunload` prompt from an app with unsaved
 * changes can keep the user on the page, and nothing tells us that it happened. If the page is
 * still here after this long, the next `logout` call redirects again.
 */
const REDIRECT_TIMEOUT_MS = 10_000;

export class SessionExpired {
  /**
   * The reason the session ended. Requests that fail after that can't tell why it ended, so a
   * generic reason never replaces a specific one, even when the redirect has to happen again.
   */
  private reason?: LogoutReason;

  /**
   * Set while the browser is leaving the page. The page keeps running until then, so concurrent
   * requests that fail can each call `logout`.
   */
  private redirectTimer?: ReturnType<typeof setTimeout>;

  constructor(
    private application: ApplicationStart,
    private logoutUrl: string,
    private tenant: string
  ) {}

  logout(reason: LogoutReason) {
    const currentReason = this.reason;
    const keepsCurrentReason =
      currentReason !== undefined &&
      (isSpecificLogoutReason(currentReason) || !isSpecificLogoutReason(reason));
    if (keepsCurrentReason && this.redirectTimer !== undefined) {
      return;
    }

    const redirectReason = keepsCurrentReason ? currentReason : reason;
    this.reason = redirectReason;
    clearTimeout(this.redirectTimer);
    this.redirectTimer = setTimeout(() => {
      this.redirectTimer = undefined;
    }, REDIRECT_TIMEOUT_MS);

    const next = getNextParameter();
    const provider = getProviderParameter(this.tenant);
    this.application.navigateToUrl(
      `${this.logoutUrl}?${LOGOUT_REASON_QUERY_STRING_PARAMETER}=${redirectReason}${next}${provider}`,
      { forceRedirect: true, skipAppLeave: true }
    );
  }
}
