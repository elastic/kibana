/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { AuthenticatedPrincipal } from '@kbn/core-security-common';
import type { Principal } from '@kbn/ols';

/**
 * The header a proxy sets to run a request as another user. The `Authorization` header then
 * belongs to the proxy, not to the user the request acts for.
 */
const RUN_AS_HEADER = 'es-security-runas-user';

/**
 * Everything `resolvePrincipal` needs to find who a request acts as.
 */
export interface ResolvePrincipalParams {
  /** The request to resolve. */
  request: KibanaRequest;
  /** Classifies the credential that authenticated the request. */
  getAuthenticatedPrincipal: (request: KibanaRequest) => AuthenticatedPrincipal | null;
  /**
   * Resolves the profile of the user that the credentials in the request's `Authorization` header
   * act for: the creator of an API key, Stack or UIAM, or the user of Basic credentials or of a
   * UIAM access token. It reads only the header, never a session or the user bound to a fake
   * request. Resolves `undefined` when the credentials act for no user or have no profile, and
   * throws when a lookup fails for any other reason.
   */
  getCredentialProfileId: (request: KibanaRequest) => Promise<string | undefined>;
  /** Logger for lookups that find no principal. */
  logger: Logger;
}

/**
 * Finds the principal a request acts as: the user profile of a user, or of the user that the
 * request's credentials act for, or a service account.
 *
 * @param params See {@link ResolvePrincipalParams}.
 * @returns The principal, or `undefined` when the request acts as nobody that can own or receive
 *   access: an anonymous user, a run-as request, credentials that act for no user, or a user
 *   without a profile.
 * @throws When a credential lookup fails for a reason other than the credential being gone.
 */
export const resolvePrincipal = async ({
  request,
  getAuthenticatedPrincipal,
  getCredentialProfileId,
  logger,
}: ResolvePrincipalParams): Promise<Principal | undefined> => {
  if (!request.isFakeRequest && request.auth.isAuthenticated === false) {
    return;
  }

  // The `Authorization` header belongs to the proxy, and the user the request acts for has no
  // profile that can be trusted, as in the user profile service.
  if (request.headers[RUN_AS_HEADER]) {
    return;
  }

  const authenticatedPrincipal = getAuthenticatedPrincipal(request);
  if (authenticatedPrincipal?.type === 'anonymous') {
    return;
  }

  // Covers Stack and UIAM service accounts alike, including fake requests that a workload runs as
  // its bound service account.
  if (authenticatedPrincipal?.type === 'service_account') {
    return { type: 'service_account', id: authenticatedPrincipal.serviceAccountId };
  }

  // A session gives its user's profile ID directly. Only a session sets it: a request that also
  // carries an `Authorization` header is authenticated by the header, so it doesn't get here. The
  // user that a fake request carries only describes who initiated the work, so it never counts.
  if (
    !request.isFakeRequest &&
    authenticatedPrincipal?.type === 'user' &&
    authenticatedPrincipal.userProfileId
  ) {
    return { type: 'user', id: authenticatedPrincipal.userProfileId };
  }

  // Otherwise the principal is the user that the `Authorization` header's credentials act for, on
  // a request or on the fake request a background task runs with. The lookup reads only the header,
  // so a session cookie sent with it doesn't change the answer.
  const profileId = await getCredentialProfileId(request);
  if (!profileId && request.headers.authorization) {
    logger.debug(
      'No profile found for the credentials the request carries: they act for no user, the user has no profile yet, or an API key is not searchable yet.'
    );
  }
  return profileId ? { type: 'user', id: profileId } : undefined;
};
