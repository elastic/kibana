/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import type { AxiosInstance } from 'axios';
import type { AuthContext, AuthTypeSpec } from '../connector_spec';

const authSchema = lazySchema(() =>
  z
    .object({
      integrationKey: z
        .string()
        .min(1)
        .max(100)
        .meta({
          label: 'Admin API integration key',
          helpText:
            'Integration key (ikey) from the Admin API application in the Duo Admin Panel. ' +
            'The application needs Grant resource - Read, Grant resource - Write, and Grant read log permissions.',
        }),
      secretKey: z
        .string()
        .min(1)
        .max(100)
        .meta({
          sensitive: true,
          widget: 'password',
          label: 'Admin API secret key',
          helpText: 'Secret key (skey) from the Admin API application. Shown only once when created.',
        }),
      authIntegrationKey: z
        .string()
        .max(100)
        .optional()
        .meta({
          label: 'Auth API integration key (optional)',
          helpText:
            'Integration key (ikey) from a separate Auth API application in the Duo Admin Panel. ' +
            'Required for the authenticate and preauthUser actions.',
        }),
      authSecretKey: z
        .string()
        .max(100)
        .optional()
        .meta({
          sensitive: true,
          widget: 'password',
          label: 'Auth API secret key (optional)',
          helpText:
            'Secret key (skey) from the Auth API application. Required for authenticate and preauthUser actions.',
        }),
    })
    .meta({ label: 'Duo HMAC v2' })
);

type AuthSchemaType = z.infer<typeof authSchema>;

/**
 * Duo HMAC v2 (SHA-1) authentication.
 * Credentials are stored as secrets; per-request signing is handled in duoRequest (client.ts).
 */
export const DuoHmacAuth: AuthTypeSpec<AuthSchemaType> = {
  id: 'duo_hmac',
  schema: authSchema,
  configure: async (_ctx: AuthContext, axiosInstance: AxiosInstance): Promise<AxiosInstance> => {
    return axiosInstance;
  },
};
