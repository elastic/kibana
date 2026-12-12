/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getDeclaredTokenUrls, isDeclaredTokenUrl } from './declared_token_urls';
import { GCP_TOKEN_URL } from './auth_types/gcp_jwt_helpers';
import { AKS_TOKEN_URL } from './auth_types/kubernetes_aks';

describe('getDeclaredTokenUrls', () => {
  it('returns the fixed token URLs that auth types request through the connector client', () => {
    expect(getDeclaredTokenUrls({ types: ['gcp_service_account', 'kubernetes_gke'] })).toEqual({
      gcp_service_account: [GCP_TOKEN_URL],
      kubernetes_gke: [GCP_TOKEN_URL],
    });
  });

  it('leaves out token URLs requested through getToken, which checks allowedHosts itself', () => {
    expect(
      getDeclaredTokenUrls({
        types: [
          'kubernetes_aks',
          {
            type: 'oauth_client_credentials',
            defaults: { tokenUrl: 'https://login.example.com/oauth/token' },
          },
        ],
      })
    ).toEqual({});
  });

  it('leaves out auth types without a fixed token URL', () => {
    expect(
      getDeclaredTokenUrls({
        types: ['bearer', 'oauth_client_credentials', 'not_an_auth_type'],
      })
    ).toEqual({});
    expect(getDeclaredTokenUrls(undefined)).toEqual({});
  });
});

describe('isDeclaredTokenUrl', () => {
  it('matches the same scheme, host and path, whatever the query', () => {
    expect(isDeclaredTokenUrl([GCP_TOKEN_URL], GCP_TOKEN_URL)).toBe(true);
    expect(isDeclaredTokenUrl([GCP_TOKEN_URL], `${GCP_TOKEN_URL}?a=b`)).toBe(true);
  });

  it('matches one path segment for each placeholder', () => {
    expect(
      isDeclaredTokenUrl(
        [AKS_TOKEN_URL],
        'https://login.microsoftonline.com/my-tenant/oauth2/v2.0/token'
      )
    ).toBe(true);
    expect(
      isDeclaredTokenUrl([AKS_TOKEN_URL], 'https://login.microsoftonline.com//oauth2/v2.0/token')
    ).toBe(false);
    expect(
      isDeclaredTokenUrl([AKS_TOKEN_URL], 'https://login.microsoftonline.com/a/b/oauth2/v2.0/token')
    ).toBe(false);
  });

  it.each([
    ['another host', 'https://evil.example.com/token'],
    ['a host that only starts the same', 'https://oauth2.googleapis.com.evil.example.com/token'],
    ['another port', 'https://oauth2.googleapis.com:8443/token'],
    ['another scheme', 'http://oauth2.googleapis.com/token'],
    ['another path', 'https://oauth2.googleapis.com/v1/secrets'],
    ['a longer path', 'https://oauth2.googleapis.com/token/extra'],
    ['a path that walks back out', 'https://oauth2.googleapis.com/token/../v1/secrets'],
    ['something that is not a URL', 'not a url'],
  ])('does not match %s', (_, url) => {
    expect(isDeclaredTokenUrl([GCP_TOKEN_URL], url)).toBe(false);
  });

  it('matches nothing for a pattern whose host is a placeholder', () => {
    expect(
      isDeclaredTokenUrl(['https://{domain}/oauth/token'], 'https://evil.example.com/oauth/token')
    ).toBe(false);
    expect(
      isDeclaredTokenUrl(['https://{domain}.okta.com/token'], 'https://a.okta.com/token')
    ).toBe(false);
  });
});
