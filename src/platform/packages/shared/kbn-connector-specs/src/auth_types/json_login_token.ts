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
import * as i18n from './translations';
import { pemCaTlsSchemaFields } from './pem_ca_tls_schema';

export const JSON_LOGIN_TOKEN_AUTH_ID = 'json_login_token';

/** The fields a spec sets in its auth `defaults`: hidden in the form and fixed to the spec's value. */
const specFieldMeta = () => ({
  loginPath: { label: i18n.JSON_LOGIN_TOKEN_AUTH_LOGIN_PATH_LABEL, hidden: true },
  tokenHeader: { label: i18n.JSON_LOGIN_TOKEN_AUTH_TOKEN_HEADER_LABEL, hidden: true },
  loginProviderName: { label: i18n.JSON_LOGIN_TOKEN_AUTH_LOGIN_PROVIDER_LABEL, hidden: true },
});

const authSchema = lazySchema(() =>
  z
    .object({
      username: z
        .string()
        .min(1, { message: i18n.BASIC_AUTH_USERNAME_REQUIRED_MESSAGE })
        .max(1024)
        .meta({ label: i18n.BASIC_AUTH_USERNAME_LABEL }),
      password: z
        .string()
        .min(1, { message: i18n.BASIC_AUTH_PASSWORD_REQUIRED_MESSAGE })
        .max(4096)
        .meta({ sensitive: true, label: i18n.BASIC_AUTH_PASSWORD_LABEL }),
      loginPath: z
        .string()
        .max(256)
        .regex(/^\/(?!\/)[^?#\s\\]*$/, { message: i18n.JSON_LOGIN_TOKEN_AUTH_LOGIN_PATH_MESSAGE })
        .meta(specFieldMeta().loginPath),
      tokenHeader: z
        .string()
        .max(128)
        .regex(/^[A-Za-z0-9-]+$/, { message: i18n.JSON_LOGIN_TOKEN_AUTH_TOKEN_HEADER_MESSAGE })
        .meta(specFieldMeta().tokenHeader),
      loginProviderName: z
        .string()
        .max(128)
        .regex(/^[\w.-]+$/, { message: i18n.JSON_LOGIN_TOKEN_AUTH_LOGIN_PROVIDER_MESSAGE })
        .meta(specFieldMeta().loginProviderName)
        .optional(),
      ...pemCaTlsSchemaFields(),
    })
    .meta({ label: i18n.JSON_LOGIN_TOKEN_AUTH_LABEL })
);

export type JsonLoginTokenAuthSchema = z.infer<typeof authSchema>;

/**
 * Username and password exchanged for a session token, for appliances such as F5 BIG-IP.
 *
 * This is the BIG-IP iControl REST login flow, not a generic one: the framework posts
 * `{ username, password, loginProviderName }` as JSON to `loginPath` on the origin of the
 * connector's requests, reads the token at `token.token` of the JSON answer and keeps it in the
 * connector token store, so all executions of the connector share one session. The server
 * implementation sends the token in the `tokenHeader` header on every request.
 *
 * The spec sets `loginPath`, `tokenHeader` and, if the server needs it, `loginProviderName` in its
 * auth `defaults`. They are hidden in the form, and the secrets schema accepts only the spec's
 * values, so the API can't point the login or the token elsewhere. Optional PEM CA / verification
 * mode cover self-signed appliances.
 */
export const JsonLoginTokenAuth: AuthTypeDefinition = {
  id: JSON_LOGIN_TOKEN_AUTH_ID,
  schema: authSchema,
  normalizeSchema: (defaults?: Record<string, unknown>) => {
    const shape: Record<string, z.ZodType> = { ...authSchema.shape };
    for (const [key, meta] of Object.entries(specFieldMeta())) {
      const value = defaults?.[key];
      if (typeof value === 'string') {
        shape[key] = z.enum([value]).default(value).meta(meta);
      } else if (key === 'loginProviderName') {
        // Not sent unless the spec sets it.
        delete shape[key];
      }
    }
    return z.object(shape).meta(authSchema.meta() ?? {});
  },
};
