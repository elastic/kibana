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

export class SessionExpired {
  /**
   * The reason of the redirect that is already in progress. The page keeps running until the
   * browser leaves it, so concurrent requests that fail can each call `logout`, and the last
   * redirect wins.
   */
  private pendingReason?: LogoutReason;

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
    const next = getNextParameter();
    const provider = getProviderParameter(this.tenant);
    this.application.navigateToUrl(
      `${this.logoutUrl}?${LOGOUT_REASON_QUERY_STRING_PARAMETER}=${reason}${next}${provider}`,
      { forceRedirect: true, skipAppLeave: true }
    );
  }
}
