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
import * as i18n from './translations';

export const CUSTOM_HEADERS_AUTH_ID = 'custom_headers';

export const CUSTOM_HEADERS_MAX_COUNT = 20;
const MAX_HEADER_NAME_LENGTH = 256;
const MAX_HEADER_VALUE_LENGTH = 8192;
// RFC 9110 token characters.
const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
// Headers the HTTP client sets itself, or that would change how the request is framed.
const RESERVED_HEADER_NAMES = new Set([
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'upgrade',
  'te',
  'trailer',
]);

const authSchema = lazySchema(() =>
  z
    .object({
      headers: z
        .record(
          z
            .string()
            .min(1)
            .max(MAX_HEADER_NAME_LENGTH)
            .refine((name) => HEADER_NAME_PATTERN.test(name), {
              message: i18n.CUSTOM_HEADERS_INVALID_NAME_MESSAGE,
            })
            .refine((name) => !RESERVED_HEADER_NAMES.has(name.toLowerCase()), {
              message: i18n.CUSTOM_HEADERS_RESERVED_NAME_MESSAGE,
            }),
          z
            .string()
            .min(1, { message: i18n.CUSTOM_HEADERS_VALUE_REQUIRED_MESSAGE })
            .max(MAX_HEADER_VALUE_LENGTH)
            .refine((value) => !/[\r\n]/.test(value), {
              message: i18n.CUSTOM_HEADERS_INVALID_VALUE_MESSAGE,
            })
        )
        .refine((headers) => Object.keys(headers).length > 0, {
          message: i18n.CUSTOM_HEADERS_REQUIRED_MESSAGE,
        })
        .refine((headers) => Object.keys(headers).length <= CUSTOM_HEADERS_MAX_COUNT, {
          message: i18n.CUSTOM_HEADERS_TOO_MANY_MESSAGE(CUSTOM_HEADERS_MAX_COUNT),
        })
        .meta({
          widget: 'keyValue',
          label: i18n.CUSTOM_HEADERS_LABEL,
          helpText: i18n.CUSTOM_HEADERS_HELP_TEXT,
          sensitive: true,
          maxItems: CUSTOM_HEADERS_MAX_COUNT,
        }),
    })
    .meta({ label: i18n.CUSTOM_HEADERS_AUTH_LABEL })
);

type AuthSchemaType = z.infer<typeof authSchema>;

export const CustomHeadersAuth: AuthTypeSpec<AuthSchemaType> = {
  id: CUSTOM_HEADERS_AUTH_ID,
  schema: authSchema,
  configure: async (
    _: AuthContext,
    axiosInstance: AxiosInstance,
    secret: AuthSchemaType
  ): Promise<AxiosInstance> => {
    Object.entries(secret.headers).forEach(([name, value]) => {
      axiosInstance.defaults.headers.common[name] = value;
    });
    return axiosInstance;
  },
  getAuthHeaders: async (
    _: AuthContext,
    secret: AuthSchemaType
  ): Promise<Record<string, string>> => ({ ...secret.headers }),
};
