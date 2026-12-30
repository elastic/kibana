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

export const BASIC_LOGIN_TOKEN_AUTH_ID = 'basic_login_token';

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
        .regex(/^\/([^\/?#\s\\][^?#\s\\]*)?$/, {
          message: i18n.BASIC_LOGIN_TOKEN_AUTH_LOGIN_PATH_MESSAGE,
        })
        .meta({ label: i18n.BASIC_LOGIN_TOKEN_AUTH_LOGIN_PATH_LABEL, hidden: true }),
      ...pemCaTlsSchemaFields(),
    })
    .meta({ label: i18n.BASIC_LOGIN_TOKEN_AUTH_LABEL })
);

export type BasicLoginTokenAuthSchema = z.infer<typeof authSchema>;

/**
 * Username and password exchanged for a session token at a login path of the API host.
 *
 * This is the Forescout Web API login flow, not a generic one: before the first request of an
 * execution, the server implementation posts the username and password as a form body to
 * `loginPath` on the origin of that request, and sends the raw response body, a JWT, as the
 * `Authorization` header (no `Bearer` prefix). The spec sets `loginPath` in its auth `defaults`
 * (the field is hidden). Optional PEM CA / verification mode cover self-signed appliances.
 */
export const BasicLoginTokenAuth: AuthTypeDefinition = {
  id: BASIC_LOGIN_TOKEN_AUTH_ID,
  schema: authSchema,
};
