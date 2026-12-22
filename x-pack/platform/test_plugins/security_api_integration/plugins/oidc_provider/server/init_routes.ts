/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IRouter } from '@kbn/core/server';
import { createTokens } from '@kbn/security-api-integration-helpers/oidc/oidc_tools';
import { boundedString, urlString, z } from '@kbn/zod';

export function initRoutes(router: IRouter) {
  let nonce = '';
  router.get(
    {
      path: '/oidc_provider/authorize',
      validate: {
        query: z.object({
          redirect_uri: urlString.warn({ label: 'oidc_provider.authorize.redirect_uri' }),
          state: boundedString.warn({ maxLength: 4096, label: 'oidc_provider.authorize.state' }),
          nonce: boundedString.warn({ maxLength: 4096, label: 'oidc_provider.authorize.nonce' }),
        }),
      },
      security: {
        authc: {
          enabled: false,
          reason:
            'This route simulates an identity provider endpoint and does not require authentication.',
        },
        authz: { enabled: false, reason: '' },
      },
    },
    async (context, request, response) => {
      nonce = request.query.nonce;

      return response.redirected({
        headers: {
          location: `${request.query.redirect_uri}?code=code1&state=${request.query.state}`,
        },
      });
    }
  );

  router.get(
    {
      path: '/oidc_provider/endsession',
      security: {
        authc: {
          enabled: false,
          reason:
            'This route simulates an identity provider endpoint and does not require authentication.',
        },
        authz: { enabled: false, reason: '' },
      },
      validate: {
        query: z.object({
          post_logout_redirect_uri: urlString.warn({
            label: 'oidc_provider.endsession.post_logout_redirect_uri',
          }),
        }),
      },
    },
    async (context, request, response) => {
      return response.redirected({
        headers: { location: request.query.post_logout_redirect_uri || '/' },
      });
    }
  );

  router.post(
    {
      path: '/api/oidc_provider/setup',
      security: {
        authc: {
          enabled: false,
          reason:
            'This route simulates an identity provider endpoint and does not require authentication.',
        },
        authz: { enabled: false, reason: '' },
      },
      validate: { body: (value) => ({ value }) },
    },
    (context, request, response) => {
      nonce = request.body.nonce;
      return response.ok({ body: {} });
    }
  );

  router.post(
    {
      path: '/api/oidc_provider/token_endpoint/{issuer?}',
      security: {
        authc: {
          enabled: false,
          reason:
            'This route simulates an identity provider endpoint and does not require authentication.',
        },
        authz: { enabled: false, reason: '' },
      },
      validate: {
        body: (value) => ({ value }),
        params: z.strictObject({
          issuer: urlString
            .warn({ label: 'oidc_provider.token_endpoint.issuer' })
            .default('https://test-op.elastic.co'),
        }),
      },
      // Token endpoint needs authentication (with the client credentials) but we don't attempt to
      // validate this OIDC behavior here
      options: { xsrfRequired: false },
    },
    (context, request, response) => {
      const userId = request.body.code.substring(4);

      const { accessToken, idToken } = createTokens(userId, nonce, request.params.issuer);
      return response.ok({
        body: {
          access_token: accessToken,
          token_type: 'Bearer',
          refresh_token: `valid-refresh-token${userId}`,
          expires_in: 3600,
          id_token: idToken,
        },
      });
    }
  );

  router.get(
    {
      path: '/api/oidc_provider/userinfo_endpoint',
      security: {
        authc: {
          enabled: false,
          reason:
            'This route simulates an identity provider endpoint and does not require authentication.',
        },
        authz: { enabled: false, reason: '' },
      },
      validate: false,
    },
    (context, request, response) => {
      const accessToken = (request.headers.authorization as string).substring(7);
      if (accessToken === 'valid-access-token1') {
        return response.ok({
          body: {
            sub: 'user1',
            name: 'Tony Stark',
            given_name: 'Tony',
            family_name: 'Stark',
            preferred_username: 'ironman',
            email: 'ironman@avengers.com',
          },
        });
      }

      if (accessToken === 'valid-access-token2') {
        return response.ok({
          body: {
            sub: 'user2',
            name: 'Peter Parker',
            given_name: 'Peter',
            family_name: 'Parker',
            preferred_username: 'spiderman',
            email: 'spiderman@avengers.com',
          },
        });
      }

      if (accessToken === 'valid-access-token3') {
        return response.ok({
          body: {
            sub: 'user3',
            name: 'Bruce Banner',
            given_name: 'Bruce',
            family_name: 'Banner',
            preferred_username: 'hulk',
            email: 'hulk@avengers.com',
          },
        });
      }

      return response.ok({ body: {} });
    }
  );
}
