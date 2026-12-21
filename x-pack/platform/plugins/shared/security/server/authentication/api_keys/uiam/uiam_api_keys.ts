/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { timingSafeEqual } from 'crypto';

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { getAuthenticatedPrincipal } from '@kbn/core-security-common';
import {
  HTTPAuthorizationHeader,
  isExternalUiamCredential,
  isUiamCredential,
} from '@kbn/core-security-server';
import type {
  ConvertUiamAPIKeysResponse,
  GrantAPIKeyResult,
  GrantOrCloneUiamAPIKeyParams,
  GrantUiamAPIKeyParams,
  InvalidateAPIKeyResult,
  InvalidateUiamAPIKeyParams,
  UiamAPIKeysType,
} from '@kbn/security-plugin-types-server';

import type { SecurityLicense } from '../../../../common';
import { getDetailedErrorMessage } from '../../../errors';
import {
  type ReferentialApiKeyOption,
  type UiamServicePublic,
  isExternalApiKey as userHasExternalApiKey,
} from '../../../uiam';
import { getUiamClientAuthentication } from '../../../uiam/get_client_authentication';
import type { APIKeyAuthenticator, RequestCredentials } from '../../authenticator';
import { isTokenExpiredError } from '../../is_token_expired_error';
import { toServiceAccountGrantError } from '../service_account_grant_error';

/**
 * Options required to construct a UiamAPIKeys instance.
 */
export interface UiamAPIKeysOptions {
  logger: Logger;
  license: SecurityLicense;
  uiam: UiamServicePublic;
  authenticator: APIKeyAuthenticator;
}

/**
 * UIAM answers a clone with these when it does not accept Kibana (401, 403), has no clone endpoint
 * (404), or finds that the source key has no access to the project (403). They usually point at the
 * project's UIAM configuration.
 */
const CLONE_REFUSAL_STATUS_CODES = new Set([401, 403, 404]);

/**
 * Class responsible for managing UIAM-specific API key operations.
 * This class handles API key grants, clones and invalidations through the UIAM service.
 */
export class UiamAPIKeys implements UiamAPIKeysType {
  private readonly logger: Logger;
  private readonly license: SecurityLicense;
  private readonly uiam: UiamServicePublic;
  private readonly authenticator: APIKeyAuthenticator;

  constructor({ logger, license, uiam, authenticator }: UiamAPIKeysOptions) {
    this.logger = logger;
    this.license = license;
    this.uiam = uiam;
    this.authenticator = authenticator;
  }

  /**
   * Grants an API key via the UIAM service.
   *
   * @param request The Kibana request instance containing the authorization header.
   * @param params The parameters for creating the API key (name and optional expiration).
   * @returns A promise that resolves to a GrantAPIKeyResult object containing the API key details, or null if the license is not enabled.
   * @throws {Error} If the request does not contain an authorization header or if the credential is not a UIAM credential.
   */
  async grant(
    request: KibanaRequest,
    params: GrantUiamAPIKeyParams
  ): Promise<GrantAPIKeyResult | null> {
    if (!this.license.isEnabled()) {
      return null;
    }

    const credentials = this.authenticator.getRequestCredentials(request);
    if (!credentials) {
      throw new Error(
        'Unable to determine if request has UIAM credentials, request does not contain an authorization header'
      );
    }

    this.logger.debug('Trying to grant an API key');
    this.logger.debug(`Using authorization scheme: ${credentials.authorizationHeader.scheme}`);

    // Provided credential must be a UIAM credential with appropriate prefix
    if (!isUiamCredential(credentials.authorizationHeader)) {
      const nonUiamCredentialError =
        'Cannot grant API key: provided credential is not compatible with UIAM';
      this.logger.error(nonUiamCredentialError);
      throw new Error(nonUiamCredentialError);
    }

    try {
      const result = await this.grantWithReauthentication(
        request,
        credentials,
        (await this.grantsReferentialApiKey(request, credentials.authorizationHeader))
          ? { ...params, referential: true }
          : params
      );
      this.logger.debug('API key was granted successfully');
      return result;
    } catch (error) {
      const serviceAccountError = toServiceAccountGrantError(
        error,
        this.authenticator.getCurrentUser(request)
      );
      // A refused service account is the caller's to fix, not a Kibana failure.
      this.logger[serviceAccountError ? 'warn' : 'error'](
        `Failed to grant API key: ${getDetailedErrorMessage(error)}`
      );
      throw serviceAccountError ?? error;
    }
  }

  /**
   * Grants with the current UIAM credential and permits one reauthentication after token expiry.
   * @param request The original incoming request that owns the session and any external-key marker.
   * @param credentials The credential snapshot used by the first attempt.
   * @param params Credential-independent API-key settings, reused for both attempts.
   */
  private async grantWithReauthentication(
    request: KibanaRequest,
    credentials: RequestCredentials,
    params: GrantUiamAPIKeyParams & ReferentialApiKeyOption
  ): Promise<GrantAPIKeyResult> {
    const grantOnce = async (currentCredentials: RequestCredentials) => {
      const { id, key, description } = await this.uiam.grantApiKey(
        currentCredentials.authorizationHeader,
        params,
        this.isExternalApiKey(request)
          ? null
          : getUiamClientAuthentication({ headers: currentCredentials.authHeaders })
      );
      return { id, name: description, api_key: key };
    };

    try {
      return await grantOnce(credentials);
    } catch (error) {
      if (!isTokenExpiredError(error)) {
        throw error;
      }

      const renewedCredentials = await this.authenticator.reauthenticate(
        request,
        credentials.authHeaders
      );
      if (!renewedCredentials) {
        throw error;
      }

      // Reauthentication validates the replacement credential. Retrying another expiry could loop
      // indefinitely on a broken session, so a second failure must reach the normal error handler.
      return grantOnce(renewedCredentials);
    }
  }

  /**
   * Whether the key a request asks for must be referential, because the credential acts as a UIAM
   * service account. UIAM can't limit a referential key, so the request leaves out the limit.
   *
   * The authenticated user answers first. Without one, such as on the request Relay hands to Task
   * Manager for a service account's bearer token, only UIAM can tell. The same goes for an API key,
   * which can be a referential one. A person's session or token never is.
   */
  private async grantsReferentialApiKey(
    request: KibanaRequest,
    authorization: HTTPAuthorizationHeader
  ): Promise<boolean> {
    const user = this.authenticator.getCurrentUser(request);
    if (user) {
      const principal = getAuthenticatedPrincipal(user);
      if (principal?.type === 'service_account' && principal.variant === 'uiam') {
        return true;
      }
      if (authorization.scheme.toLowerCase() !== 'apikey') {
        return false;
      }
    }
    return this.authenticatesAsServiceAccount(request);
  }

  /**
   * Whether UIAM authenticates the credential the request carries as a service account: a service
   * account's access token, or a referential API key. A failed lookup is treated as a no, so the
   * request keeps its limit and UIAM decides.
   */
  private async authenticatesAsServiceAccount(request: KibanaRequest): Promise<boolean> {
    try {
      return await this.uiam.authenticatesAsServiceAccount(request);
    } catch (error) {
      this.logger.warn(
        `Failed to tell whether UIAM authenticates the credential as a service account, assuming it does not: ${getDetailedErrorMessage(
          error
        )}`
      );
      return false;
    }
  }

  /**
   * Grants a new internal UIAM API key from the request's credential (a session or an access token),
   * like `grant`. When the credential is itself a UIAM API key, internal or user-created, it clones
   * that key instead, so the new key keeps the source key's creator and expiration, and is limited to
   * the applications of projects. A referential key is cloned into a referential key, which follows
   * its service account and can't be limited.
   *
   * If UIAM answers the clone with a 401, 403 or 404 (a client certificate it does not accept, no
   * clone endpoint, or a source key without access to the project), it throws a server error (500):
   * that usually points at the project's UIAM configuration, to fix and not to hide behind a grant
   * that loses the creator. Any other clone failure, such as a revoked source key (UIAM's 400), is
   * thrown as UIAM's own error.
   *
   * @param request The Kibana request carrying the credential to grant or clone from.
   * @param params The name of the new API key.
   * @returns The new API key, or null if the license is not enabled.
   */
  async grantOrClone(
    request: KibanaRequest,
    { name }: GrantOrCloneUiamAPIKeyParams
  ): Promise<GrantAPIKeyResult | null> {
    if (!this.license.isEnabled()) {
      return null;
    }

    const authorization = UiamAPIKeys.getAuthorizationHeader(request);

    // `_clone` takes an API key as its source, so a session or a token has none to clone. UIAM
    // clones an external (user-created) key too.
    const isUiamApiKey =
      isUiamCredential(authorization) && authorization.scheme.toLowerCase() === 'apikey';
    if (!isUiamApiKey) {
      return this.grant(request, { name });
    }

    this.logger.debug('Trying to clone an API key');
    try {
      const { id, key, description } = await this.uiam.cloneApiKey(
        authorization.credentials,
        name,
        { referential: await this.authenticatesAsServiceAccount(request) }
      );
      this.logger.debug('API key was cloned successfully');
      return { id, name: description, api_key: key };
    } catch (e) {
      this.logger.error(`Failed to clone API key: ${getDetailedErrorMessage(e)}`);
      if (!Boom.isBoom(e) || !CLONE_REFUSAL_STATUS_CODES.has(e.output.statusCode)) {
        throw e;
      }

      // The caller must not see UIAM's 401 or 403 as if its own credentials were wrong. The message
      // carries UIAM's compact `[code/type] message`; the whole payload is in the log above.
      throw Boom.badImplementation(
        `UIAM refused to clone an API key (${e.output.statusCode}). This points to the project's ` +
          `UIAM configuration, such as the client certificate or the UIAM version, or to the ` +
          `source key's access to the project: ${e.message}`,
        e
      );
    }
  }

  /**
   * Invalidates an API key via the UIAM service.
   *
   * @param request The Kibana request instance containing the authorization header.
   * @param params The parameters containing the ID of the API key to invalidate.
   * @returns A promise that resolves to an InvalidateAPIKeyResult object indicating the result of the operation, or null if the license is not enabled.
   * @throws {Error} If the request does not contain an authorization header or if the credential is not a UIAM credential.
   */
  async invalidate(
    request: KibanaRequest,
    params: InvalidateUiamAPIKeyParams
  ): Promise<InvalidateAPIKeyResult | null> {
    if (!this.license.isEnabled()) {
      return null;
    }

    const authorization = UiamAPIKeys.getAuthorizationHeader(request);
    const { id } = params;

    this.logger.debug(`Trying to invalidate API key ${id}`);

    if (!isUiamCredential(authorization)) {
      const uiamCredentialError = 'Cannot invalidate API key: not a UIAM API key';
      this.logger.error(uiamCredentialError);
      throw new Error(uiamCredentialError);
    }

    try {
      await this.uiam?.revokeApiKey(request, id);

      this.logger.debug(`API key ${id} was invalidated successfully`);

      return {
        invalidated_api_keys: [id],
        previously_invalidated_api_keys: [],
        error_count: 0,
      };
    } catch (e) {
      const errorMessage = `Failed to invalidate API key ${id}: ${getDetailedErrorMessage(e)}`;
      this.logger.error(errorMessage);

      const code = Boom.isBoom(e)
        ? (e.output.payload as Record<string, any>)?.error?.code
        : undefined;

      return {
        invalidated_api_keys: [],
        previously_invalidated_api_keys: [],
        error_count: 1,
        error_details: [
          {
            type: 'exception',
            reason: errorMessage,
            ...(code ? { code } : {}),
          },
        ],
      };
    }
  }

  /**
   * Converts Elasticsearch API keys into UIAM API keys.
   *
   * @param keys Array containing the keys to convert.
   * @returns A promise that resolves to a response containing per-key success/failure results, or null if the license is not enabled.
   */
  async convert(keys: string[]): Promise<ConvertUiamAPIKeysResponse | null> {
    if (!this.license.isEnabled()) {
      return null;
    }

    this.logger.debug(`Trying to convert ${keys.length} API key(s)`);

    try {
      return await this.uiam.convertApiKeys(keys);
    } catch (e) {
      this.logger.error(`Failed to convert API keys: ${getDetailedErrorMessage(e)}`);
      throw e;
    }
  }

  /**
   * Returns the header(s) trusted loopback callers stamp on real requests carrying an internal
   * UIAM (`essu_`) credential (see {@link UiamAPIKeysType.getInternalCallerAttestationHeaders}).
   */
  getInternalCallerAttestationHeaders(credential: HTTPAuthorizationHeader) {
    return this.uiam.getInternalCallerAttestationHeaders(credential);
  }

  isOwnClientAuthentication(value: string): boolean {
    const own = this.uiam.getClientAuthentication().value;
    const presented = Buffer.from(value);
    const expected = Buffer.from(own);
    return presented.length === expected.length && timingSafeEqual(presented, expected);
  }

  /**
   * A fake request has no authenticated user to inspect, so the external marker set by its builder
   * is the only signal that it carries an external key.
   */
  isExternalApiKey(request: KibanaRequest): boolean {
    return (
      isExternalUiamCredential(request) ||
      userHasExternalApiKey(this.authenticator.getCurrentUser(request))
    );
  }

  /**
   * Extracts and returns the authorization header from the request.
   *
   * @param request The Kibana request instance.
   * @returns The HTTP authorization header extracted from the request.
   * @throws {Error} If the request does not contain an authorization header.
   */
  static getAuthorizationHeader(request: Pick<KibanaRequest, 'headers'>) {
    const authorizationHeader = HTTPAuthorizationHeader.parseFromRequest(request);

    if (!authorizationHeader) {
      throw new Error(
        `Unable to determine if request has UIAM credentials, request does not contain an authorization header`
      );
    }

    return authorizationHeader;
  }
}
