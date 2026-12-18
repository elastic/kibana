/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { KibanaRequest } from '@kbn/core-http-server';

/**
 * Cloud privileges evaluated by UIAM for the principal behind a request. Every check is scoped to
 * the Cloud organization Kibana is configured with and fails when there is none.
 */
export interface CoreUiamAuthorizationService {
  /**
   * Whether the user behind the request may view the organization's billing details
   * (UIAM `billing-details:get`, granted by `billing-admin` and `organization-admin`).
   * The request must carry UIAM credentials (`hasUiamCredential`); the call fails for any other
   * credential.
   * @param request The request whose credentials the check is evaluated for.
   */
  canViewBillingDetails(request: KibanaRequest): Promise<boolean>;

  /**
   * Whether the user behind the request may invite members into the organization (UIAM
   * `organization-invitation:create`, granted by `organization-admin`). The request must carry
   * UIAM credentials (`hasUiamCredential`); the call fails for any other credential.
   * @param request The request whose credentials the check is evaluated for.
   */
  canInviteOrganizationMembers(request: KibanaRequest): Promise<boolean>;

  /**
   * Exchanges the UIAM credentials of the user behind the request for a short-lived ephemeral token,
   * to call another Elastic service on the user's behalf. Send only this token to that service:
   * Kibana's own client authentication stays between Kibana and UIAM.
   * The request must carry UIAM credentials; the call fails for any other credential.
   * @param request The request whose credentials are exchanged.
   */
  getEphemeralToken(request: KibanaRequest): Promise<string>;
}
