/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod';

import {
  OAUTH_CLIENT_LOGO_MAX_DATA_LENGTH,
  OAUTH_CLIENT_LOGO_MEDIA_TYPES,
  OAUTH_CLIENT_NAME_MAX_LENGTH,
  OAUTH_CONNECTION_NAME_MAX_LENGTH,
  OAUTH_MAX_STRING_FIELD_LENGTH,
  OAUTH_MAX_URI_LENGTH,
  OAUTH_REDIRECT_URIS_MAX_SIZE,
} from '../../../common/oauth/constants';

export const clientLogoSchema = lazySchema(() =>
  z.strictObject({
    media_type: z.enum(OAUTH_CLIENT_LOGO_MEDIA_TYPES),
    data: z.string().min(1).max(OAUTH_CLIENT_LOGO_MAX_DATA_LENGTH),
  })
);

export const clientTypeSchema = lazySchema(() => z.enum(['public', 'confidential']));

export const redirectUrisSchema = lazySchema(() =>
  z.array(z.string().min(1).max(OAUTH_MAX_URI_LENGTH)).min(1).max(OAUTH_REDIRECT_URIS_MAX_SIZE)
);

export const clientMetadataSchema = lazySchema(() =>
  z.record(
    z.string().max(OAUTH_MAX_STRING_FIELD_LENGTH),
    z.string().max(OAUTH_MAX_STRING_FIELD_LENGTH)
  )
);

export const nullableClientMetadataSchema = lazySchema(() =>
  z.record(
    z.string().max(OAUTH_MAX_STRING_FIELD_LENGTH),
    z.string().max(OAUTH_MAX_STRING_FIELD_LENGTH).nullable()
  )
);

export const createClientBodySchema = lazySchema(() =>
  z.strictObject({
    client_name: z.string().min(1).max(OAUTH_CLIENT_NAME_MAX_LENGTH),
    client_type: clientTypeSchema.optional(),
    client_metadata: clientMetadataSchema.optional(),
    client_logo: clientLogoSchema.optional(),
    redirect_uris: redirectUrisSchema.optional(),
  })
);

export const updateClientBodySchema = lazySchema(() =>
  z
    .strictObject({
      client_name: z.string().max(OAUTH_CLIENT_NAME_MAX_LENGTH).nullable().optional(),
      client_metadata: nullableClientMetadataSchema.optional(),
      client_logo: clientLogoSchema.nullable().optional(),
      redirect_uris: redirectUrisSchema.optional(),
    })
    .default({})
);

export const updateConnectionBodySchema = lazySchema(() =>
  z.strictObject({
    name: z.string().min(1).max(OAUTH_CONNECTION_NAME_MAX_LENGTH),
  })
);
