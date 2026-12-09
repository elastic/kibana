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
import { isString } from 'lodash';
import type { AuthContext, AuthTypeSpec } from '../connector_spec';
import * as i18n from './translations';
import { withValuePrefix } from './with_value_prefix';

const HEADER_FIELD_DEFAULT = 'Api-Key';
const authSchema = lazySchema(() =>
  z
    .object({
      headerField: z
        .string()
        .min(1, { message: i18n.HEADER_AUTH_REQUIRED_MESSAGE })
        .default(HEADER_FIELD_DEFAULT)
        .meta({ label: i18n.HEADER_AUTH_LABEL, sensitive: true }),
      apiKey: z
        .string()
        .min(1, { message: i18n.API_KEY_AUTH_REQUIRED_MESSAGE })
        .meta({ label: i18n.API_KEY_AUTH_LABEL, sensitive: true }),
    })
    .meta({ label: i18n.API_KEY_HEADER_AUTHENTICATION_LABEL })
);

type AuthSchemaType = z.infer<typeof authSchema>;
type NormalizedAuthSchemaType = Record<string, string>;

/**
 * Header-based authentication (generic)
 * Use for: API keys, custom headers (X-API-Key, etc.)
 */
export const ApiKeyHeaderAuth: AuthTypeSpec<AuthSchemaType> = {
  id: 'api_key_header',
  schema: authSchema,
  normalizeSchema: (defaults?: Record<string, unknown>) => {
    const existingMeta = authSchema.meta() ?? {};
    const schemaToUse = z.object({
      ...authSchema.shape,
    });

    if (defaults) {
      // get the default values for the headerField
      const headerField: string =
        defaults.headerField && isString(defaults.headerField)
          ? defaults.headerField
          : HEADER_FIELD_DEFAULT;
      // DEMO ONLY, not for merge: optional `valuePrefix` (default none). The prefix is added when
      // the secret is validated, so what Actions stores and every header path (axios client,
      // sandbox credentials, native execute) already carries the full header value.
      const valuePrefix =
        defaults.valuePrefix && isString(defaults.valuePrefix) ? defaults.valuePrefix : undefined;
      const apiKeySchema = valuePrefix
        ? schemaToUse.shape.apiKey
            .overwrite((value) => withValuePrefix(valuePrefix, value))
            .meta(schemaToUse.shape.apiKey.meta() ?? {})
        : schemaToUse.shape.apiKey;
      return z.object({
        [headerField]: apiKeySchema,
      });
    }

    return schemaToUse.meta(existingMeta);
  },
  configure: async (
    _: AuthContext,
    axiosInstance: AxiosInstance,
    secret: NormalizedAuthSchemaType
  ): Promise<AxiosInstance> => {
    // set global defaults
    Object.keys(secret)
      .filter((key) => key !== 'authType')
      .forEach((key) => {
        axiosInstance.defaults.headers.common[key] = secret[key];
      });

    return axiosInstance;
  },
  getAuthHeaders: async (
    _: AuthContext,
    secret: NormalizedAuthSchemaType
  ): Promise<Record<string, string>> => {
    const headers: Record<string, string> = {};
    Object.keys(secret)
      .filter((key) => key !== 'authType')
      .forEach((key) => {
        headers[key] = secret[key];
      });
    return headers;
  },
};
