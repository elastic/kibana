/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { KibanaRequest } from '@kbn/core-http-server';

import type { ES_CLIENT_AUTHENTICATION_HEADER } from './attestation';

/**
 * Headers that present an internal UIAM credential together with its client authentication.
 */
export interface UiamInternalCredentialHeaders {
  /** The credential with its scheme, such as `Bearer <token>`. */
  authorization: string;
  /** The client authentication for the credential, such as `Assertion <jwt>`. */
  [ES_CLIENT_AUTHENTICATION_HEADER]: string;
}

/**
 * UIAM authentication for the principal behind a request.
 */
export interface CoreUiamAuthenticationService {
  /**
   * Exchanges the UIAM credential on the request, a token or an API key, for an ephemeral token.
   * Returns the headers for a call to another Elastic service on behalf of the same principal. The
   * client authentication in the result is short-lived, so call this before each outbound request
   * and do not store the result. The call fails when the request has no UIAM credential.
   *
   * UIAM sets the lifetime of the ephemeral token, three days by default. The token is only
   * accepted together with a valid client authentication.
   * @param request The request that carries the UIAM credential.
   */
  getEphemeralTokenHeaders(request: KibanaRequest): Promise<UiamInternalCredentialHeaders>;
}
