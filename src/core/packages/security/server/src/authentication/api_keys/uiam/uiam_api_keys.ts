/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { KibanaRequest } from '@kbn/core-http-server';

import type { GrantAPIKeyResult, InvalidateAPIKeyResult } from '../api_keys';
import type { HTTPAuthorizationHeader } from '../../http_authentication';

/**
 * Interface for managing UIAM-specific API key operations.
 * This interface handles API key grants and invalidations through the UIAM service.
 */
export interface UiamAPIKeysType {
  /**
   * Grants an API key via the UIAM service.
   *
   * @param request The Kibana request instance containing the authorization header.
   * @param params The parameters for creating the API key (name and optional expiration).
   * @returns A promise that resolves to a GrantAPIKeyResult object containing the API key details, or null if the license is not enabled.
   * @throws {Error} If the request does not contain an authorization header or if the credential is not a UIAM credential.
   */
  grant(request: KibanaRequest, params: GrantUiamAPIKeyParams): Promise<GrantAPIKeyResult | null>;

  /**
   * Grants a new internal UIAM API key from the request's credential (a session or an access token),
   * like `grant`. When the credential is itself a UIAM API key, internal or user-created, it clones
   * that key instead, so the new key keeps the source key's creator and expiration, and actions it
   * performs can be traced back to the user who created the source key.
   *
   * A clone that UIAM answers with a 401, 403 or 404 throws a server error (500). That usually
   * points at the project's UIAM configuration (a client certificate UIAM does not accept, or no
   * clone endpoint), but a 403 can also mean that the source key has no access to the project: the
   * error message carries UIAM's own code to tell them apart. Any other failure, such as a revoked
   * source key (UIAM's 400), is thrown as UIAM's own error.
   *
   * @param request The Kibana request instance containing the credential to grant or clone from.
   * @param params The parameters for creating the API key (name).
   * @returns A promise that resolves to a GrantAPIKeyResult object containing the API key details, or null if the license is not enabled.
   * @throws {Error} If the request does not contain an authorization header or if the credential is not a UIAM credential.
   */
  grantOrClone(
    request: KibanaRequest,
    params: GrantOrCloneUiamAPIKeyParams
  ): Promise<GrantAPIKeyResult | null>;

  /**
   * Invalidates an API key via the UIAM service.
   *
   * @param request The Kibana request instance containing the authorization header.
   * @param params The parameters containing the ID of the API key to invalidate.
   * @returns A promise that resolves to an InvalidateAPIKeyResult object indicating the result of the operation, or null if the license is not enabled.
   * @throws {Error} If the request does not contain an authorization header or if the credential is not a UIAM credential.
   */
  invalidate(
    request: KibanaRequest,
    params: InvalidateUiamAPIKeyParams
  ): Promise<InvalidateAPIKeyResult | null>;

  /**
   * Converts Elasticsearch API keys into UIAM API keys.
   *
   * @param keys The base64-encoded Elasticsearch API key values to convert.
   * @returns A promise that resolves to a response containing per-key success/failure results, or null if the license is not enabled.
   */
  convert(keys: string[]): Promise<ConvertUiamAPIKeysResponse | null>;

  /**
   * Returns the header(s) a trusted in-process consumer stamps on a real loopback HTTP request that
   * carries an internal UIAM (`essu_`) API key, so that Kibana re-attaches the UIAM shared secret on
   * that request's behalf when it calls Elasticsearch. The value proves the request is internal
   * without ever exposing the shared secret to the consumer, and cannot be forged without it.
   *
   * Spread the result into the outbound headers (last, so a caller-supplied value cannot win). Read
   * it right before the loopback call, do not persist it.
   *
   * @param credential The credential the request will carry. The result only authorizes that one
   * credential, so it cannot be reused for another and is worthless once the credential expires.
   */
  getInternalCallerAttestationHeaders(credential: HTTPAuthorizationHeader): Record<string, string>;

  /** True if `value` equals Kibana's UIAM shared secret. */
  isOwnClientAuthentication(value: string): boolean;

  /**
   * True if the request carries a user-created (external) UIAM API key, either as its authenticated
   * credential or, for a fake request, as marked by `markExternalUiamCredential`.
   */
  isExternalApiKey(request: KibanaRequest): boolean;
}

/**
 * Parameters for granting a UIAM API key.
 */
export interface GrantUiamAPIKeyParams {
  /**
   * Name for the API key
   */
  name: string;

  /**
   * Optional expiration time for the API key
   */
  expiration?: string;
}

/**
 * Parameters for granting or cloning a UIAM API key.
 */
export interface GrantOrCloneUiamAPIKeyParams {
  /**
   * Name for the new API key
   */
  name: string;
}

/**
 * Parameters for invalidating a UIAM API key.
 */
export interface InvalidateUiamAPIKeyParams {
  /**
   * ID of the API key to invalidate
   */
  id: string;
}

/**
 * A successful result from converting an Elasticsearch API key into a UIAM API key.
 */
export interface ConvertUiamAPIKeyResultSuccess {
  status: 'success';
  id: string;
  key: string;
  description: string;
  organization_id: string;
  internal: boolean;
  role_assignments: Record<string, unknown>;
  creation_date: string;
  expiration_date: string | null;
}

/**
 * A failed result from converting an Elasticsearch API key into a UIAM API key.
 */
export interface ConvertUiamAPIKeyResultFailed {
  status: 'failed';
  code: string;
  message: string;
  resource: string | null;
  type: string;
}

/**
 * A single result entry from the convert API keys operation; either success or failure.
 */
export type ConvertUiamAPIKeyResult =
  | ConvertUiamAPIKeyResultSuccess
  | ConvertUiamAPIKeyResultFailed;

/**
 * Response from the UIAM convert API keys operation.
 */
export interface ConvertUiamAPIKeysResponse {
  results: ConvertUiamAPIKeyResult[];
}
