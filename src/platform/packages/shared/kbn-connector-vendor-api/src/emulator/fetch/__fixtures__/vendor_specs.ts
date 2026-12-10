/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OpenApiDocument } from '../../schema/types';
import { combineEmulators } from '../combine_emulators';
import { createEmulatorFetch } from '../create_emulator_fetch';

export const GRAPH = 'https://graph.vendor.example/v1.0';
export const TOKEN_URL = 'https://login.vendor.example/token';

const profile = { type: 'object', properties: { name: { type: 'string' } } };

// Two connectors on one vendor host, as Outlook and OneDrive share Microsoft Graph.
export const graphSpec = (path: string): OpenApiDocument => ({
  openapi: '3.0.3',
  info: { title: 'Graph', version: '1' },
  servers: [{ url: GRAPH }],
  components: {
    securitySchemes: {
      oauth: {
        type: 'oauth2',
        flows: { clientCredentials: { tokenUrl: TOKEN_URL, scopes: {} } },
      },
    },
  },
  security: [{ oauth: [] }],
  paths: {
    '/me': {
      get: {
        operationId: 'getMe',
        responses: {
          '200': { description: 'ok', content: { 'application/json': { schema: profile } } },
        },
      },
    },
    [path]: {
      get: {
        operationId: `get${path.replace(/\W/g, '')}`,
        responses: { '204': { description: 'ok' } },
      },
    },
  },
});

// A vendor host that comes from connector config, as Zendesk's does.
export const tenantSpec: OpenApiDocument = {
  openapi: '3.0.3',
  info: { title: 'Tenant', version: '1' },
  servers: [
    { url: 'https://{subdomain}.tenant.example/api', variables: { subdomain: { default: 'x' } } },
  ],
  paths: {
    '/tickets': {
      get: { operationId: 'listTickets', responses: { '204': { description: 'ok' } } },
    },
  },
};

// A self-hosted product: its relative server matches any host, and `/{a}/{b}` most paths.
export const selfHostedSpec: OpenApiDocument = {
  openapi: '3.0.3',
  info: { title: 'Self-hosted', version: '1' },
  servers: [{ url: '/' }],
  paths: {
    '/{a}/{b}': { get: { operationId: 'getItem', responses: { '204': { description: 'ok' } } } },
  },
};

// A self-hosted product whose server is only a host variable, as Okta's `https://{yourOktaDomain}`.
export const anyHostSpec: OpenApiDocument = {
  ...selfHostedSpec,
  servers: [{ url: 'https://{host}', variables: { host: { default: 'example.com' } } }],
};

// The same, with the host variable limited to the vendor's regions.
export const regionHostSpec: OpenApiDocument = {
  ...selfHostedSpec,
  servers: [
    {
      url: 'https://{region}',
      variables: { region: { default: 'eu.region.example', enum: ['eu.region.example'] } },
    },
  ],
};

export const vendorSpec: OpenApiDocument = {
  openapi: '3.0.3',
  info: { title: 'Vendor', version: '1' },
  servers: [{ url: 'https://api.vendor.example/v2' }],
  components: {
    securitySchemes: {
      oauth: {
        type: 'oauth2',
        flows: {
          clientCredentials: { tokenUrl: 'https://auth.vendor.example/a/token', scopes: {} },
        },
      },
    },
  },
  paths: {
    '/scrape': { post: { operationId: 'scrape', responses: { '204': { description: 'ok' } } } },
  },
};

export const fixture = (name: string) => [
  { operation: { method: 'get', path: '/me' }, response: { status: 200, body: { name } } },
];

export const bearer = (token: string): RequestInit => ({
  headers: { authorization: `Bearer ${token}` },
});

export const createCombined = () =>
  combineEmulators({
    outlook: createEmulatorFetch({
      specs: [graphSpec('/me/messages')],
      fixtures: fixture('outlook'),
    }),
    one_drive: createEmulatorFetch({
      specs: [graphSpec('/me/drive')],
      fixtures: fixture('one_drive'),
    }),
    tenant: createEmulatorFetch({ specs: [tenantSpec] }),
  });
