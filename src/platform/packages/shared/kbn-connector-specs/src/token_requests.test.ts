/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { authTypeSpecs } from '../server';
import type { AuthTypeTokenRequests, NormalizedAuthType } from './connector_spec';
import { GCP_TOKEN_URL } from './auth_types/gcp_jwt_helpers';
import { AKS_TOKEN_URL } from './auth_types/kubernetes_aks';

const JWT_BEARER = 'urn:ietf:params:oauth:grant-type:jwt-bearer';
const TOKEN_URL = 'https://login.example.com/oauth/token';
const AUTHORIZATION_URL = 'https://login.example.com/oauth/authorize';

interface TokenRequestsCase {
  readonly authType: string;
  readonly defaults: Readonly<Record<string, unknown>>;
  readonly expected: AuthTypeTokenRequests;
}

// What each auth type sends, as the actions plugin's token flows do. Keep in step with them: the
// emulator answers these requests, and sentThroughClient exempts a token URL from allowedHosts.
const CASES: readonly TokenRequestsCase[] = [
  {
    authType: 'oauth_client_credentials',
    defaults: {},
    expected: { grants: [{ grantType: 'client_credentials' }] },
  },
  {
    authType: 'oauth_client_credentials',
    defaults: { tokenUrl: TOKEN_URL },
    expected: { grants: [{ grantType: 'client_credentials' }], tokenUrl: TOKEN_URL },
  },
  {
    authType: 'oauth_client_credentials_private_key_jwt',
    defaults: { tokenUrl: TOKEN_URL },
    expected: { grants: [{ grantType: 'client_credentials' }], tokenUrl: TOKEN_URL },
  },
  {
    authType: 'oauth_jwt_bearer',
    defaults: { tokenUrl: TOKEN_URL },
    expected: { grants: [{ grantType: JWT_BEARER }], tokenUrl: TOKEN_URL },
  },
  {
    authType: 'oauth_authorization_code',
    defaults: {},
    expected: {
      grants: [{ grantType: 'authorization_code' }, { grantType: 'refresh_token' }],
      authorizes: true,
    },
  },
  {
    authType: 'oauth_authorization_code',
    defaults: {
      tokenUrl: TOKEN_URL,
      authorizationUrl: AUTHORIZATION_URL,
      accessTokenPath: 'authed_user.access_token',
    },
    expected: {
      grants: [
        { grantType: 'authorization_code', accessTokenPath: 'authed_user.access_token' },
        { grantType: 'refresh_token', accessTokenPath: 'authed_user.access_token' },
      ],
      tokenUrl: TOKEN_URL,
      authorizes: true,
      authorizationUrl: AUTHORIZATION_URL,
    },
  },
  {
    authType: 'oauth_password',
    defaults: {},
    expected: { grants: [{ grantType: 'password', bodyFormat: 'form' }] },
  },
  {
    authType: 'oauth_password',
    defaults: { tokenUrl: TOKEN_URL, requestBodyFormat: 'json', usernameField: 'login' },
    expected: {
      grants: [{ grantType: 'password', bodyFormat: 'json', usernameField: 'login' }],
      tokenUrl: TOKEN_URL,
    },
  },
  {
    authType: 'kubernetes_aks',
    defaults: {},
    expected: { grants: [{ grantType: 'client_credentials' }], tokenUrl: AKS_TOKEN_URL },
  },
  {
    authType: 'gcp_service_account',
    defaults: {},
    expected: {
      grants: [{ grantType: JWT_BEARER }],
      tokenUrl: GCP_TOKEN_URL,
      sentThroughClient: true,
    },
  },
  {
    authType: 'kubernetes_gke',
    defaults: {},
    expected: {
      grants: [{ grantType: JWT_BEARER }],
      tokenUrl: GCP_TOKEN_URL,
      sentThroughClient: true,
    },
  },
];

const authTypes = Object.values(authTypeSpecs) as NormalizedAuthType[];
const findAuthType = (id: string): NormalizedAuthType | undefined =>
  authTypes.find((authType) => authType.id === id);

describe('tokenRequests', () => {
  it('has a case for every auth type that declares token requests', () => {
    const declaring = authTypes.filter(({ tokenRequests }) => tokenRequests).map(({ id }) => id);

    expect([...new Set(CASES.map(({ authType }) => authType))].sort()).toEqual(declaring.sort());
  });

  it.each(CASES.map((testCase) => [testCase.authType, testCase] as const))(
    '%s declares what it sends',
    (_, { authType, defaults, expected }) => {
      expect(findAuthType(authType)?.tokenRequests?.(defaults)).toEqual(expected);
    }
  );
});
