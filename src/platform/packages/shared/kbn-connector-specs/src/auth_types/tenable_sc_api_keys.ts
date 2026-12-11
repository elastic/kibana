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

export const TENABLE_SC_API_KEYS_AUTH_ID = 'tenable_sc_api_keys';

const authSchema = lazySchema(() =>
  z
    .object({
      accessKey: z
        .string()
        .trim()
        .min(1, { message: i18n.TENABLE_SC_ACCESS_KEY_REQUIRED_MESSAGE })
        .max(256)
        .meta({ label: i18n.TENABLE_SC_ACCESS_KEY_LABEL, sensitive: true }),
      secretKey: z
        .string()
        .trim()
        .min(1, { message: i18n.TENABLE_SC_SECRET_KEY_REQUIRED_MESSAGE })
        .max(256)
        .meta({ label: i18n.TENABLE_SC_SECRET_KEY_LABEL, sensitive: true }),
      ...pemCaTlsSchemaFields(),
    })
    .meta({ label: i18n.TENABLE_SC_API_KEYS_AUTH_LABEL })
);

export type TenableScApiKeysAuthSchema = z.infer<typeof authSchema>;

/**
 * Tenable Security Center API keys: an access key and a secret key sent together in the
 * `x-apikey` header, with an optional PEM CA and verification mode for servers that present a
 * certificate from a private authority.
 */
export const TenableScApiKeysAuth: AuthTypeDefinition = {
  id: TENABLE_SC_API_KEYS_AUTH_ID,
  schema: authSchema,
};
