/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import { lazySchema, z } from '@kbn/zod/v4';
import type { ConnectorSpec } from '../../connector_spec';
import { GRAPH_DEFAULT_SCOPE, TOKEN_URL_PLACEHOLDER } from '../microsoft_entra_id/constants';
import { buildGraphUrl, callGraph } from '../microsoft_entra_id/graph_client';
import { userActions } from '../microsoft_entra_id/user_actions';
import type { RequestInput } from './types';
import { RequestInputSchema } from './types';

const fields = {
  tokenUrl: lazySchema(() =>
    z
      .url()
      .max(512)
      .regex(
        /^https:\/\/login\.microsoftonline\.com\/[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\/oauth2\/v2\.0\/token$/,
        'Use the Microsoft Entra token URL for your tenant.'
      )
  ),
  scope: lazySchema(() => z.literal(GRAPH_DEFAULT_SCOPE).default(GRAPH_DEFAULT_SCOPE)),
};

const meta = {
  tokenUrl: {
    placeholder: TOKEN_URL_PLACEHOLDER,
    helpText: i18n.translate('connectorSpecs.microsoftGraph.tokenUrl.helpText', {
      defaultMessage: 'Replace the tenant ID in the URL with your Microsoft Entra tenant ID.',
    }),
  },
  scope: { hidden: true },
};

export const MicrosoftGraph: ConnectorSpec = {
  metadata: {
    id: '.microsoft-graph',
    displayName: 'Microsoft Graph',
    description: i18n.translate('connectorSpecs.microsoftGraph.description', {
      defaultMessage:
        'Call Microsoft Graph from a workflow with the permissions of a Microsoft Entra app.',
    }),
    minimumLicense: 'enterprise',
    supportedFeatureIds: ['workflows'],
  },
  auth: {
    types: [
      {
        type: 'oauth_client_credentials',
        defaults: {},
        overrides: { fields, meta },
      },
      {
        type: 'oauth_client_credentials_private_key_jwt',
        isRecommended: true,
        defaults: { algorithm: 'PS256', certificateBinding: 'x5t#S256' },
        overrides: {
          fields,
          meta: {
            ...meta,
            algorithm: { hidden: true },
            certificateBinding: { hidden: true },
            keyId: { hidden: true },
          },
        },
      },
    ],
  },
  actions: {
    request: {
      isTool: false,
      scope: 'destroy',
      description:
        'Call a Microsoft Graph endpoint when a product connector has no matching action. Returns the HTTP status, response headers and data for one request.',
      input: RequestInputSchema,
      handler: async (ctx, { apiVersion, method, path, query, headers, body }: RequestInput) => {
        const {
          status,
          headers: responseHeaders,
          data,
        } = await callGraph(ctx, 'Microsoft Graph request', {
          method,
          url: buildGraphUrl(ctx, path, query, apiVersion),
          headers: { 'Content-Type': 'application/json', ...headers },
          data: typeof body === 'string' ? body : JSON.stringify(body),
          // Axios otherwise quotes plain text sent with the default JSON content type.
          transformRequest: [],
        });
        return { status, headers: { ...responseHeaders }, data };
      },
    },
    resetUserPassword: userActions.resetUserPassword,
  },
  test: {
    enabled: true,
    description:
      'Checks that Microsoft Entra issued an access token. Does not check Graph permissions.',
    handler: async ({ client }) => {
      // Both sign-in methods obtain a token before the handler runs.
      if (!client.defaults?.headers.common.Authorization) {
        throw new Error('Microsoft Entra did not return an access token.');
      }
      return {};
    },
  },
};
