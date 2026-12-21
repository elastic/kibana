/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { GOOGLE_AUTHORIZATION_URL } from '../token_urls';

// A spec as converted from a Google API Discovery document, such as Gmail's: Discovery names no
// authorization URL, so it declares Google's original one, and its operations list their scopes.
export const discoverySpec = {
  openapi: '3.0.3',
  info: { title: 'Gmail API', version: 'v1' },
  servers: [{ url: 'https://gmail.googleapis.com' }],
  paths: {
    '/gmail/v1/users/{userId}/profile': {
      get: {
        operationId: 'gmail.users.getProfile',
        parameters: [{ in: 'path', name: 'userId', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Successful response' } },
        security: [{ Oauth2: ['https://mail.google.com/'] }],
      },
    },
  },
  components: {
    securitySchemes: {
      Oauth2: {
        type: 'oauth2',
        flows: {
          authorizationCode: {
            authorizationUrl: GOOGLE_AUTHORIZATION_URL,
            tokenUrl: 'https://oauth2.googleapis.com/token',
            scopes: { 'https://mail.google.com/': 'Read, compose, send, and delete your email' },
          },
        },
      },
    },
  },
};
