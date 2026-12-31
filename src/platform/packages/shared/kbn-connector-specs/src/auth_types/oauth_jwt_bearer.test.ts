/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import axios from 'axios';
import type { AuthContext } from '../connector_spec';
import { OAuthJwtBearer } from './oauth_jwt_bearer';

const SECRETS = {
  tokenUrl: 'https://example.service-now.com/oauth_token.do',
  clientId: 'client-id',
  clientSecret: 'client-secret',
  keyId: 'key-id',
  subject: 'kibana@example.com',
  privateKey: '-----BEGIN PRIVATE KEY-----\nkey\n-----END PRIVATE KEY-----',
};

const contextWithToken = (token: string | null) => {
  const getToken = jest.fn().mockResolvedValue(token);
  return { getToken, ctx: { getToken } as unknown as AuthContext };
};

describe('OAuthJwtBearer', () => {
  it('accepts a private key without a passphrase', () => {
    expect(OAuthJwtBearer.schema.safeParse(SECRETS).success).toBe(true);
  });

  it.each(['tokenUrl', 'clientId', 'clientSecret', 'keyId', 'subject', 'privateKey'])(
    'requires %s',
    (field) => {
      expect(OAuthJwtBearer.schema.safeParse({ ...SECRETS, [field]: '' }).success).toBe(false);
    }
  );

  it('marks the secrets as sensitive', () => {
    expect(z.toJSONSchema(OAuthJwtBearer.schema).properties).toMatchObject({
      clientSecret: { sensitive: true },
      privateKey: { sensitive: true },
      passphrase: { sensitive: true },
    });
  });

  it('uses the access token for the requests', async () => {
    const { ctx, getToken } = contextWithToken('Bearer token');

    const client = await OAuthJwtBearer.configure(ctx, axios.create(), SECRETS);

    expect(getToken).toHaveBeenCalledWith({ authType: 'oauth_jwt_bearer', ...SECRETS });
    expect(client.defaults.headers.common.Authorization).toBe('Bearer token');
  });

  it('fails when there is no access token', async () => {
    const { ctx } = contextWithToken(null);

    await expect(OAuthJwtBearer.configure(ctx, axios.create(), SECRETS)).rejects.toThrow(
      'Unable to retrieve new access token'
    );
  });
});
