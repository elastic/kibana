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

export const API_KEY_HEADER_WITH_TLS_AUTH_ID = 'api_key_header_with_tls';

const authSchema = lazySchema(() =>
  z
    .object({
      apiKey: z
        .string()
        .min(1, { message: i18n.API_KEY_AUTH_REQUIRED_MESSAGE })
        .meta({ label: i18n.API_KEY_AUTH_LABEL, sensitive: true }),
      headerField: z
        .string()
        .optional()
        .meta({ label: i18n.API_KEY_HEADER_WITH_TLS_AUTH_HEADER_FIELD_LABEL, hidden: true }),
      ...pemCaTlsSchemaFields(),
    })
    .meta({ label: i18n.API_KEY_HEADER_WITH_TLS_AUTH_LABEL })
);

export type ApiKeyHeaderWithTlsAuthSchema = z.infer<typeof authSchema>;

/**
 * Raw header API-key auth with optional PEM CA / verification mode.
 *
 * Use for self-hosted HTTPS APIs that take the raw key in a header with no Bearer
 * prefix and may present a private or self-signed certificate. The key goes in
 * `Authorization` (for example MISP automation keys) unless the spec sets another
 * header name in `headerField` through its auth `defaults` (for example `X-PAN-KEY`
 * for PAN-OS). The header is fixed per spec: the secrets schema accepts only the spec's
 * header, and has no `headerField` when the spec sets none, so the API can't change it.
 */
export const ApiKeyHeaderWithTlsAuth: AuthTypeDefinition = {
  id: API_KEY_HEADER_WITH_TLS_AUTH_ID,
  schema: authSchema,
  normalizeSchema: (defaults?: Record<string, unknown>) => {
    const { headerField, ...otherFields } = authSchema.shape;
    const fields = Object.fromEntries(
      Object.entries<z.ZodType>(otherFields).map(([key, field]) => [
        key,
        defaults?.[key] === undefined
          ? field
          : field.default(defaults[key]).meta(field.meta() ?? {}),
      ])
    );
    const header = defaults?.headerField;
    return z
      .object(
        typeof header === 'string'
          ? {
              ...fields,
              headerField: z
                .enum([header])
                .default(header)
                .meta(headerField.meta() ?? {}),
            }
          : fields
      )
      .meta(authSchema.meta() ?? {});
  },
};
