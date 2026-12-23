/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { lazySchema, z } from '@kbn/zod/v4';
import type { AxiosInstance } from 'axios';
import type { AuthContext, AuthTypeSpec } from '../connector_spec';
import { stringDefault } from '../lib/string_default';
import * as i18n from './translations';

const OAUTH_JWT_BEARER_ID = 'oauth_jwt_bearer';
const JWT_BEARER_GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:jwt-bearer';

const PRIVATE_KEY_MARKER = /-----BEGIN (?:RSA |ENCRYPTED )?PRIVATE KEY-----/;

const authSchema = lazySchema(() =>
  z
    .object({
      tokenUrl: z
        .url()
        .max(2048)
        .meta({ label: i18n.OAUTH_TOKEN_URL_LABEL, validate: { allowedHosts: true } }),
      clientId: z
        .string()
        .min(1, { message: i18n.OAUTH_CLIENT_ID_REQUIRED_MESSAGE })
        .max(1024)
        .meta({ label: i18n.OAUTH_CLIENT_ID_LABEL }),
      clientSecret: z
        .string()
        .min(1, { message: i18n.OAUTH_CLIENT_SECRET_REQUIRED_MESSAGE })
        .max(4096)
        .meta({ label: i18n.OAUTH_CLIENT_SECRET_LABEL, sensitive: true }),
      keyId: z
        .string()
        .min(1, { message: i18n.OAUTH_JWT_BEARER_KEY_ID_REQUIRED_MESSAGE })
        .max(1024)
        .meta({ label: i18n.OAUTH_JWT_BEARER_KEY_ID_LABEL }),
      subject: z
        .string()
        .min(1, { message: i18n.OAUTH_JWT_BEARER_SUBJECT_REQUIRED_MESSAGE })
        .max(1024)
        .meta({ label: i18n.OAUTH_JWT_BEARER_SUBJECT_LABEL }),
      privateKey: z
        .string()
        .max(20000)
        .regex(PRIVATE_KEY_MARKER, {
          message: i18n.OAUTH_CLIENT_CREDENTIALS_PRIVATE_KEY_JWT_PRIVATE_KEY_INVALID_PEM_MESSAGE,
        })
        .meta({
          label: i18n.OAUTH_CLIENT_CREDENTIALS_PRIVATE_KEY_JWT_PRIVATE_KEY_LABEL,
          sensitive: true,
          widget: 'fileUpload',
          widgetOptions: { accept: '.pem,.key' },
        }),
      passphrase: z
        .string()
        .max(1024)
        .meta({
          label: i18n.OAUTH_CLIENT_CREDENTIALS_PRIVATE_KEY_JWT_PASSPHRASE_LABEL,
          sensitive: true,
        })
        .optional(),
    })
    .meta({ label: i18n.OAUTH_JWT_BEARER_LABEL })
);

type AuthSchemaType = z.infer<typeof authSchema>;

/**
 * OAuth 2.0 JWT bearer grant (RFC 7523 section 2.1). The signed JWT names the user to act as and
 * is sent with the client ID and secret.
 */
export const OAuthJwtBearer: AuthTypeSpec<AuthSchemaType> = {
  id: OAUTH_JWT_BEARER_ID,
  schema: authSchema,
  tokenRequests: (defaults) => ({
    grants: [{ grantType: JWT_BEARER_GRANT_TYPE }],
    tokenUrl: stringDefault(defaults, 'tokenUrl'),
  }),
  configure: async (
    ctx: AuthContext,
    axiosInstance: AxiosInstance,
    { tokenUrl, clientId, clientSecret, keyId, subject, privateKey, passphrase }: AuthSchemaType
  ): Promise<AxiosInstance> => {
    const token = await ctx.getToken({
      authType: OAUTH_JWT_BEARER_ID,
      tokenUrl,
      clientId,
      clientSecret,
      keyId,
      subject,
      privateKey,
      passphrase,
    });
    if (!token) {
      throw new Error(`Unable to retrieve new access token from ${tokenUrl}`);
    }
    axiosInstance.defaults.headers.common.Authorization = token;
    return axiosInstance;
  },
};
