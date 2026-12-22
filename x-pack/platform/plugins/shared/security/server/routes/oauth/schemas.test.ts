/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createClientBodySchema,
  updateClientBodySchema,
  updateConnectionBodySchema,
} from './schemas';
import {
  OAUTH_CLIENT_LOGO_MAX_DATA_LENGTH,
  OAUTH_MAX_STRING_FIELD_LENGTH,
  OAUTH_MAX_URI_LENGTH,
} from '../../../common/oauth/constants';

describe('OAuth request schemas', () => {
  it('accepts supported optional fields and preserves their values', () => {
    const body = {
      client_name: 'Client',
      client_type: 'public',
      client_metadata: { '': '', key: 'value' },
      client_logo: { media_type: 'image/png', data: 'data' },
      redirect_uris: ['https://example.com/callback'],
    };
    expect(createClientBodySchema.parse(body)).toEqual(body);
    expect(createClientBodySchema.parse({ client_name: 'Client' })).toEqual({
      client_name: 'Client',
    });
  });

  it('accepts null update values and rejects null create values', () => {
    const body = { client_name: null, client_logo: null, client_metadata: { key: null } };
    expect(updateClientBodySchema.parse(body)).toEqual(body);
    expect(updateClientBodySchema.parse(undefined)).toEqual({});
    expect(
      createClientBodySchema.safeParse({ client_name: 'Client', client_logo: null }).success
    ).toBe(false);
    expect(
      createClientBodySchema.safeParse({ client_name: 'Client', client_metadata: { key: null } })
        .success
    ).toBe(false);
  });

  it.each([
    { client_name: 'Client', client_type: 'unsupported' },
    { client_name: 'Client', client_logo: { media_type: 'image/svg+xml', data: 'data' } },
    { client_name: 'Client', client_logo: { media_type: 'image/png', data: '' } },
    {
      client_name: 'Client',
      client_logo: {
        media_type: 'image/png',
        data: 'a'.repeat(OAUTH_CLIENT_LOGO_MAX_DATA_LENGTH + 1),
      },
    },
    { client_name: 'Client', client_logo: { media_type: 'image/png', data: 'data', extra: true } },
    {
      client_name: 'Client',
      client_metadata: { ['a'.repeat(OAUTH_MAX_STRING_FIELD_LENGTH + 1)]: 'value' },
    },
    {
      client_name: 'Client',
      client_metadata: { key: 'a'.repeat(OAUTH_MAX_STRING_FIELD_LENGTH + 1) },
    },
    { client_name: 'Client', redirect_uris: [''] },
    { client_name: 'Client', redirect_uris: ['a'.repeat(OAUTH_MAX_URI_LENGTH + 1)] },
  ])('rejects invalid client input %#', (body) => {
    expect(createClientBodySchema.safeParse(body).success).toBe(false);
  });

  it('rejects unknown update fields and empty connection names', () => {
    expect(updateClientBodySchema.safeParse({ resource: 'other' }).success).toBe(false);
    expect(updateConnectionBodySchema.safeParse({ name: '' }).success).toBe(false);
    expect(updateConnectionBodySchema.safeParse({ name: 'name', extra: true }).success).toBe(false);
  });
});
