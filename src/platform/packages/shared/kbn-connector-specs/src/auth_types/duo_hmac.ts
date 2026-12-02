/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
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
          label: i18n.translate('connectorSpecs.ciscoDuo.auth.integrationKey.label', {
            defaultMessage: 'Admin API integration key',
          }),
          helpText: i18n.translate('connectorSpecs.ciscoDuo.auth.integrationKey.helpText', {
            defaultMessage:
              'Integration key (ikey) from the Admin API application in the Duo Admin Panel. ' +
              'The application needs Grant resource - Read, Grant resource - Write, and Grant read log permissions.',
          }),
        }),
      secretKey: z
        .string()
        .min(1)
        .max(100)
        .meta({
          sensitive: true,
          widget: 'password',
          label: i18n.translate('connectorSpecs.ciscoDuo.auth.secretKey.label', {
            defaultMessage: 'Admin API secret key',
          }),
          helpText: i18n.translate('connectorSpecs.ciscoDuo.auth.secretKey.helpText', {
            defaultMessage:
              'Secret key (skey) from the Admin API application. Shown only once when created.',
          }),
        }),
      authIntegrationKey: z
        .string()
        .max(100)
        .optional()
        .meta({
          label: i18n.translate('connectorSpecs.ciscoDuo.auth.authIntegrationKey.label', {
            defaultMessage: 'Auth API integration key (optional)',
          }),
          helpText: i18n.translate('connectorSpecs.ciscoDuo.auth.authIntegrationKey.helpText', {
            defaultMessage:
              'Integration key (ikey) from a separate Auth API application in the Duo Admin Panel. ' +
              'Required for the authenticate and preauthUser actions.',
          }),
        }),
      authSecretKey: z
        .string()
        .max(100)
        .optional()
        .meta({
          sensitive: true,
          widget: 'password',
          label: i18n.translate('connectorSpecs.ciscoDuo.auth.authSecretKey.label', {
            defaultMessage: 'Auth API secret key (optional)',
          }),
          helpText: i18n.translate('connectorSpecs.ciscoDuo.auth.authSecretKey.helpText', {
            defaultMessage:
              'Secret key (skey) from the Auth API application. Required for authenticate and preauthUser actions.',
          }),
        }),
    })
    .meta({
      label: i18n.translate('connectorSpecs.ciscoDuo.auth.label', {
        defaultMessage: 'Duo HMAC v2',
      }),
    })
);

type AuthSchemaType = z.infer<typeof authSchema>;

/**
 * Duo HMAC v2 (SHA-1) authentication.
 * Credentials are stored as secrets; per-request signing is handled in duoRequest (client.ts).
 */
export const DuoHmacAuth: AuthTypeSpec<AuthSchemaType> = {
  id: 'duo_hmac',
  schema: authSchema,
  // Per-request HMAC signing is handled by duoRequest() in client.ts.
  // Declarative connectors cannot call that helper, so reject this auth type for
  // YAML specs until a signing hook is available.
  programmaticOnly: true,
  configure: async (_ctx: AuthContext, axiosInstance: AxiosInstance): Promise<AxiosInstance> => {
    return axiosInstance;
  },
};
