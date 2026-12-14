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
const PENDING_REDIRECT_TIMEOUT_MS = 10_000;

export class SessionExpired {
  /**
   * The reason of the redirect that is already in progress. The page keeps running until the
   * browser leaves it, so concurrent requests that fail can each call `logout`, and the last
   * redirect wins.
   */
  private pendingReason?: LogoutReason;
  private pendingReasonTimer?: ReturnType<typeof setTimeout>;

  constructor(
    private application: ApplicationStart,
    private logoutUrl: string,
    private tenant: string
  ) {}

  logout(reason: LogoutReason) {
    if (
      this.pendingReason !== undefined &&
      (isSpecificLogoutReason(this.pendingReason) || !isSpecificLogoutReason(reason))
    ) {
      return;
    }

    this.pendingReason = reason;
    clearTimeout(this.pendingReasonTimer);
    this.pendingReasonTimer = setTimeout(() => {
      this.pendingReason = undefined;
    }, PENDING_REDIRECT_TIMEOUT_MS);

    const next = getNextParameter();
    const provider = getProviderParameter(this.tenant);
    this.application.navigateToUrl(
      `${this.logoutUrl}?${LOGOUT_REASON_QUERY_STRING_PARAMETER}=${reason}${next}${provider}`,
      { forceRedirect: true, skipAppLeave: true }
    );
  }
}
