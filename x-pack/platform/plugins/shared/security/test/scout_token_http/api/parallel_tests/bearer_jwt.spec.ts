/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';

import { apiTest } from '../../../scout/api/fixtures';
import { createAccessToken } from '../../../scout/api/fixtures/access_token';

// These tokens are signed with the key in `x-pack/platform/test_plugins/security_api_integration/packages/helpers/oidc/jwks.json`,
// which is what the JWT realms of the `token_http` server config set trust. Real Cloud projects
// configure their JWT realm differently, so valid tokens cannot be handcrafted there.
const jsonWebTokenRequiresSecret =
  'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJodHRwczovL2tpYmFuYS5lbGFzdGljLmNvL2p3dC8iLCJzdWIiOiJlbGFzdGljLWFnZW50IiwiYXVkIjoiZWxhc3RpY3NlYXJjaCIsIm5hbWUiOiJFbGFzdGljIEFnZW50IiwiaWF0Ijo5NDY2ODQ4MDAsImV4cCI6NDA3MDkwODgwMH0.P7RHKZlLskS5DfVRqoVO4ivoIq9rXl2-GW6hhC9NvTSkwphYivcjpTVcyENZvxTTvJJNqcyx6rF3T-7otTTIHBOZIMhZauc5dob-sqcN_mT2htqm3BpSdlJlz60TBq6diOtlNhV212gQCEJMPZj0MNj7kZRj_GsECrTaU7FU0A3HAzkbdx15vQJMKZiFbbQCVI7-X2J0bZzQKIWfMHD-VgHFwOe6nomT-jbYIXtCBDd6fNj1zTKRl-_uzjVqNK-h8YW1h6tE4xvZmXyHQ1-9yNKZIWC7iEaPkBLaBKQulLU5MvW3AtVDUhzm6--5H1J85JH5QhRrnKYRon7ZW5q1AQ';
const jsonWebToken =
  'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJodHRwczovL2tpYmFuYS5lbGFzdGljLmNvL2p3dC9uby1zZWNyZXQiLCJzdWIiOiJlbGFzdGljLWFnZW50LW5vLXNlY3JldCIsImF1ZCI6ImVsYXN0aWNzZWFyY2giLCJuYW1lIjoiRWxhc3RpYyBBZ2VudCIsImlhdCI6OTQ2Njg0ODAwLCJleHAiOjQwNzA5MDg4MDB9.OZ_XIDqMmoWr8XqbWE9C04l1NYMsbGXG0zGPdztT-7PuZirzbSvm8z9T7SqbvsujUMn78vpeHx1HyBukrzrBXw2PKeVCa6PGPBtJ_m1fpsCffelHGAD3n2Mu3HanQmdmamHG6JbyLGUwWJ9F31M1xWFAtnMTqP0yeaDOw_9t0WVXHAedVNjvJIrz2X09GHpa9RXxSA0hDuzPotw41kzSrCOhsiBXTNUUNiv4BQ6LNmxbIS6XcXab6LxnQEKtu7XbziaokHKjdZpVAWG8GF8fu0i77GGszNE30RBonYUUPbBrBjhEueK7M8HXTwdHCalRMGsXqD8qS0-TGzii6G-4vg';
const jsonWebTokenInvalidIssuer =
  'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJodHRwczovL2tpYmFuYS5lbGFzdGljLmNvL2p3dC9pbnZhbGlkIiwic3ViIjoiZWxhc3RpYy1hZ2VudCIsImF1ZCI6ImVsYXN0aWNzZWFyY2giLCJuYW1lIjoiRWxhc3RpYyBBZ2VudCIsImlhdCI6OTQ2Njg0ODAwLCJleHAiOjQwNzA5MDg4MDB9.XIbQM1tGanl039fNBR41FJ-GB4ZEHWWu8AYAqar_26Jje2BOt3yAVEERvbo1KcE6C20UdU1EgtXeQcwI6Bx6yi3KVkq7sRRygkq2j33lP_ZD3CfzZPiMwpIL5vOvf9J_DjUIZOhz1aqx4HYlBYkbK7xjE3gYeEvvVFAYFu2PNbtHmI-p3BAOpeCwbuogDzaSxUaUpAylBS2AJx8HCgSliKsDEwB3ICfyEawsyM7UYoDJutCjcYyP8jtGDVr_RgOaHBrwty0BsqJldmsHfkx86oUJZiO2cpMjo-lDmQgNhyFktFmnDTcBhN3jWbCJgi2FUmUU0dm4e3arzqU2xYyZiA';

interface BearerUser {
  username: string;
  authentication_provider: { name: string; type: string };
  authentication_realm: { type: string };
}

function assertUser(user: BearerUser, username: string, realmType = 'jwt') {
  expect(user.username).toBe(username);
  expect(user.authentication_provider).toStrictEqual({ name: '__http__', type: 'http' });
  expect(user.authentication_realm.type).toBe(realmType);
}

apiTest.describe('JWT bearer authentication', { tag: ['@local-stateful-classic'] }, () => {
  apiTest(
    'accepts valid JWT (with secret) via authorization Bearer header',
    async ({ apiServices }) => {
      const response = await apiServices.security.getCurrentUser({
        headers: {
          Authorization: `Bearer ${jsonWebTokenRequiresSecret}`,
          'ES-Client-Authentication': 'SharedSecret my_super_secret',
        },
      });

      expect(response).toHaveStatusCode(200);
      assertUser(response.body, 'elastic-agent');
    }
  );

  apiTest(
    'accepts valid JWT (without secret) via authorization Bearer header',
    async ({ apiServices }) => {
      const response = await apiServices.security.getCurrentUser({
        headers: {
          Authorization: `Bearer ${jsonWebToken}`,
        },
      });

      expect(response).toHaveStatusCode(200);
      assertUser(response.body, 'elastic-agent-no-secret');
    }
  );

  apiTest(
    'accepts valid JWT and non-JWT tokens that do not require secret but the secret was supplied',
    async ({ apiServices, esClient, config }) => {
      const jwtResponse = await apiServices.security.getCurrentUser({
        headers: {
          Authorization: `Bearer ${jsonWebToken}`,
          'ES-Client-Authentication': 'SharedSecret my_super_secret',
        },
      });
      expect(jwtResponse).toHaveStatusCode(200);
      assertUser(jwtResponse.body, 'elastic-agent-no-secret');

      const { accessToken } = await createAccessToken(esClient, config);
      try {
        const accessTokenResponse = await apiServices.security.getCurrentUser({
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'ES-Client-Authentication': 'SharedSecret my_super_secret',
          },
        });
        expect(accessTokenResponse).toHaveStatusCode(200);
        assertUser(accessTokenResponse.body, config.auth.username, 'reserved');
      } finally {
        await esClient.security.invalidateToken({ token: accessToken });
      }
    }
  );

  apiTest('rejects invalid JWT', async ({ apiServices }) => {
    const corruptedWithSecret = await apiServices.security.getCurrentUser({
      headers: {
        Authorization: `Bearer _${jsonWebTokenRequiresSecret}`,
        'ES-Client-Authentication': 'SharedSecret my_super_secret',
      },
    });
    expect(corruptedWithSecret).toHaveStatusCode(401);

    const corruptedWithoutSecret = await apiServices.security.getCurrentUser({
      headers: {
        Authorization: `Bearer _${jsonWebToken}`,
      },
    });
    expect(corruptedWithoutSecret).toHaveStatusCode(401);

    const invalidIssuer = await apiServices.security.getCurrentUser({
      headers: {
        Authorization: `Bearer ${jsonWebTokenInvalidIssuer}`,
      },
    });
    expect(invalidIssuer).toHaveStatusCode(401);
  });

  apiTest('rejects invalid JWT secret', async ({ apiServices }) => {
    const wrongSecret = await apiServices.security.getCurrentUser({
      headers: {
        Authorization: `Bearer ${jsonWebTokenRequiresSecret}`,
        'ES-Client-Authentication': 'SharedSecret my_wrong_secret',
      },
    });
    expect(wrongSecret).toHaveStatusCode(401);

    const wrongScheme = await apiServices.security.getCurrentUser({
      headers: {
        Authorization: `Bearer ${jsonWebTokenRequiresSecret}`,
        'ES-Client-Authentication': 'PrivateSecret my_super_secret',
      },
    });
    expect(wrongScheme).toHaveStatusCode(401);

    const malformedSecret = await apiServices.security.getCurrentUser({
      headers: {
        Authorization: `Bearer ${jsonWebTokenRequiresSecret}`,
        'ES-Client-Authentication': 'SharedSecret_my_super_secret',
      },
    });
    expect(malformedSecret).toHaveStatusCode(401);
  });

  apiTest('rejects JWT with required, but missing secret', async ({ apiServices }) => {
    const response = await apiServices.security.getCurrentUser({
      headers: {
        Authorization: `Bearer ${jsonWebTokenRequiresSecret}`,
      },
    });

    expect(response).toHaveStatusCode(401);
  });
});
