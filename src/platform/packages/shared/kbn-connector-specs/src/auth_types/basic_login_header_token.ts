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

export const BASIC_LOGIN_HEADER_TOKEN_AUTH_ID = 'basic_login_header_token';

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
          message: i18n.BASIC_LOGIN_HEADER_TOKEN_AUTH_LOGIN_PATH_MESSAGE,
        })
        .meta({
          label: i18n.BASIC_LOGIN_HEADER_TOKEN_AUTH_LOGIN_PATH_LABEL,
          hidden: true,
        }),
      tokenHeader: z
        .string()
        .max(128)
        .regex(/^[A-Za-z0-9-]+$/, {
          message: i18n.BASIC_LOGIN_HEADER_TOKEN_AUTH_TOKEN_HEADER_MESSAGE,
        })
        .meta({
          label: i18n.BASIC_LOGIN_HEADER_TOKEN_AUTH_TOKEN_HEADER_LABEL,
          hidden: true,
        }),
      ...pemCaTlsSchemaFields(),
    })
    .meta({ label: i18n.BASIC_LOGIN_HEADER_TOKEN_AUTH_LABEL })
);

export type BasicLoginHeaderTokenAuthSchema = z.infer<typeof authSchema>;

/**
 * Username and password exchanged for a session token that the server returns in a response
 * header, for appliances such as Cisco Secure Firewall Management Center.
 *
 * The framework posts to `loginPath` on the origin of the connector's requests with HTTP Basic
 * authentication, reads the token from the `tokenHeader` response header and keeps it in the
 * connector token store, so all executions of the connector share one session. The server
 * implementation sends the token in the same header on every request. The spec sets `loginPath`
 * and `tokenHeader` in its auth `defaults` (both fields are hidden). Optional PEM CA / verification
 * mode cover self-signed appliances.
 */
export const BasicLoginHeaderTokenAuth: AuthTypeDefinition = {
  id: BASIC_LOGIN_HEADER_TOKEN_AUTH_ID,
  schema: authSchema,
};
