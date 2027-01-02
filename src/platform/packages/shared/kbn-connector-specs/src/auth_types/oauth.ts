/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import type { AuthTypeDefinition } from '../connector_spec';
import { pemCaTlsSchemaFields } from './pem_ca_tls_schema';
import * as i18n from './translations';
import { stringDefault } from '../lib/string_default';

const authSchema = lazySchema(() =>
  z
    .object({
      tokenUrl: z
        .url()
        .meta({ label: i18n.OAUTH_TOKEN_URL_LABEL, validate: { allowedHosts: true } }),
      clientId: z
        .string()
        .min(1, { message: i18n.OAUTH_CLIENT_ID_REQUIRED_MESSAGE })
        .meta({ label: i18n.OAUTH_CLIENT_ID_LABEL }),
      scope: z.string().meta({ label: i18n.OAUTH_SCOPE_LABEL }).optional(),
      clientSecret: z
        .string()
        .min(1, { message: i18n.OAUTH_CLIENT_SECRET_REQUIRED_MESSAGE })
        .meta({ label: i18n.OAUTH_CLIENT_SECRET_LABEL, sensitive: true }),
      tokenEndpointAuthMethod: z
        .enum(['client_secret_post', 'client_secret_basic'])
        .meta({ label: i18n.OAUTH_TOKEN_ENDPOINT_AUTH_METHOD_LABEL, hidden: true })
        .optional(),
      tokenType: z
        .string()
        .min(1)
        .max(128)
        .optional()
        .meta({ label: i18n.OAUTH_TOKEN_TYPE_LABEL, hidden: true }),
      // Sent as the `audience` token request parameter when set. A spec that needs it sets it
      // through `defaults`; without it the token request is unchanged.
      audience: z
        .string()
        .min(1)
        .max(2048)
        .optional()
        .meta({ label: i18n.OAUTH_AUDIENCE_LABEL, hidden: true }),
      ...pemCaTlsSchemaFields(),
    })
    .meta({ label: i18n.OAUTH_LABEL })
);

export type OAuthAuthSchema = z.infer<typeof authSchema>;

/**
 * OAuth2 Client Credentials Flow
 */
export const OAuth: AuthTypeDefinition = {
  id: 'oauth_client_credentials',
  schema: authSchema,
  tokenRequests: (defaults) => ({
    grants: [{ grantType: 'client_credentials' }],
    tokenUrl: stringDefault(defaults, 'tokenUrl'),
  }),
};
