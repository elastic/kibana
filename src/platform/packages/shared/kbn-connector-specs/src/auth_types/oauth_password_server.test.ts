/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import axios from 'axios';
import { OAuthPassword } from './oauth_password_server';

const secrets = {
  tokenUrl: 'https://identity.example.com/token',
  clientId: 'client',
  username: 'user',
  password: 'password',
};

describe('OAuthPassword (server)', () => {
  const configure = async (extra: Record<string, unknown>) => {
    const getToken = jest.fn().mockResolvedValue('Bearer token');
    const ctx = {
      getToken,
      getCustomHostSettings: jest.fn(),
      logger: { debug: jest.fn(), warn: jest.fn() },
      proxySettings: undefined,
      sslSettings: {},
    } as unknown as Parameters<typeof OAuthPassword.configure>[0];
    const client = axios.create();
    const configured = await OAuthPassword.configure(ctx, client, {
      ...OAuthPassword.schema.parse(secrets),
      ...extra,
    } as Parameters<typeof OAuthPassword.configure>[2]);
    return { getToken, configured };
  };

  it('sends the CA certificate and verification mode with the token request', async () => {
    const caCert = '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----';
    const { getToken, configured } = await configure({ caCert, verificationMode: 'certificate' });
    expect(getToken).toHaveBeenCalledWith(
      expect.objectContaining({
        sslOverrides: { verificationMode: 'certificate', ca: Buffer.from(caCert, 'utf8') },
      })
    );
    expect(configured.defaults.headers.common.Authorization).toBe('Bearer token');
  });

  it('sends no TLS settings when no CA certificate or verification mode is set', async () => {
    const { getToken } = await configure({});
    expect(getToken.mock.calls[0][0]).not.toHaveProperty('sslOverrides');
  });

  it('passes the client secret with the token request only when it is set', async () => {
    const withSecret = await configure({ clientSecret: 'client-secret' });
    expect(withSecret.getToken).toHaveBeenCalledWith(
      expect.objectContaining({ clientId: 'client', clientSecret: 'client-secret' })
    );
    const withoutSecret = await configure({});
    expect(withoutSecret.getToken.mock.calls[0][0].clientSecret).toBeUndefined();
  });
});
