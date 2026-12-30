/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// A spec with token URLs for two flows, one absolute and one relative to its server.
export const spec = {
  openapi: '3.0.3',
  info: { title: 'OAuth', version: '1' },
  servers: [{ url: 'https://api.example.com/v1' }],
  security: [{ oauth: [] }],
  paths: { '/items': { get: { responses: { '200': { description: 'ok' } } } } },
  components: {
    securitySchemes: {
      oauth: {
        type: 'oauth2',
        flows: {
          clientCredentials: { tokenUrl: 'https://auth.example.com/oauth/token', scopes: {} },
          password: { tokenUrl: '/oauth/token', refreshUrl: '/oauth/refresh', scopes: {} },
        },
      },
    },
  },
};

export const FORM = { 'content-type': 'application/x-www-form-urlencoded' };
