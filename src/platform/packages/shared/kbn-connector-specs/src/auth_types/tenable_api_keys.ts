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

const KEY_MAX_LENGTH = 128;
// The two keys are joined into one header value, so neither may hold the separators or whitespace.
const KEY_PATTERN = /^[^\s;=]+$/;

const keyField = (label: string, helpText: string, requiredMessage: string, widget?: 'password') =>
  z
    .string()
    .trim()
    .min(1, { message: requiredMessage })
    .max(KEY_MAX_LENGTH)
    .regex(KEY_PATTERN, {
      message: i18n.translate('connectorSpecs.tenableApiKeys.auth.invalidKeyMessage', {
        defaultMessage: 'A Tenable API key has no spaces, semicolons or equals signs.',
      }),
    })
    .meta({ label, helpText, sensitive: true, ...(widget ? { widget } : {}) });

const authSchema = lazySchema(() =>
  z
    .object({
      accessKey: keyField(
        i18n.translate('connectorSpecs.tenableApiKeys.auth.accessKey.label', {
          defaultMessage: 'Access Key',
        }),
        i18n.translate('connectorSpecs.tenableApiKeys.auth.accessKey.helpText', {
          defaultMessage:
            'Access key of the Tenable user the connector acts as (Settings, My Account, API Keys). Every action runs with that user role and permissions.',
        }),
        i18n.translate('connectorSpecs.tenableApiKeys.auth.accessKey.requiredMessage', {
          defaultMessage: 'Access Key is required.',
        })
      ),
      secretKey: keyField(
        i18n.translate('connectorSpecs.tenableApiKeys.auth.secretKey.label', {
          defaultMessage: 'Secret Key',
        }),
        i18n.translate('connectorSpecs.tenableApiKeys.auth.secretKey.helpText', {
          defaultMessage:
            'Secret key generated with the access key. Tenable shows it only once, and generating a new pair invalidates the old one.',
        }),
        i18n.translate('connectorSpecs.tenableApiKeys.auth.secretKey.requiredMessage', {
          defaultMessage: 'Secret Key is required.',
        }),
        'password'
      ),
    })
    .meta({
      label: i18n.translate('connectorSpecs.tenableApiKeys.auth.label', {
        defaultMessage: 'Tenable API keys',
      }),
    })
);

type AuthSchemaType = z.infer<typeof authSchema>;

const toHeaders = ({ accessKey, secretKey }: AuthSchemaType): Record<string, string> => ({
  'X-ApiKeys': `accessKey=${accessKey};secretKey=${secretKey}`,
});

/**
 * Tenable API keys: an access key and a secret key, sent together in one
 * `X-ApiKeys: accessKey=...;secretKey=...` header on every request.
 */
export const TenableApiKeysAuth: AuthTypeSpec<AuthSchemaType> = {
  id: 'tenable_api_keys',
  schema: authSchema,
  configure: async (
    _: AuthContext,
    axiosInstance: AxiosInstance,
    secret: AuthSchemaType
  ): Promise<AxiosInstance> => {
    Object.assign(axiosInstance.defaults.headers.common, toHeaders(secret));
    return axiosInstance;
  },
  getAuthHeaders: async (_: AuthContext, secret: AuthSchemaType) => toHeaders(secret),
};
