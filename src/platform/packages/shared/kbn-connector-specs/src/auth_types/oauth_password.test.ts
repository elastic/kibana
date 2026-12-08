/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import axios from 'axios';
import { OAuthPassword } from './oauth_password';

const secrets = {
  tokenUrl: 'https://identity.example.com/token',
  clientId: 'client',
  username: 'user',
  password: 'password',
};

describe('OAuthPassword', () => {
  it('uses the standard username field and form encoding by default', () => {
    expect(OAuthPassword.schema.parse(secrets)).toMatchObject({
      usernameField: 'username',
      requestBodyFormat: 'form',
    });
  });

  it.each([
    'http://identity.example.com/token',
    'https://user:password@identity.example.com/token',
    'https://identity.example.com/token#fragment',
  ])('rejects unsafe token URL %s', (tokenUrl) => {
    expect(OAuthPassword.schema.safeParse({ ...secrets, tokenUrl }).success).toBe(false);
  });

  it.each(['password', 'client_id', 'grant_type'])(
    'rejects a username field that replaces %s',
    (usernameField) => {
      expect(OAuthPassword.schema.safeParse({ ...secrets, usernameField }).success).toBe(false);
    }
  );

  it.each(['username', 'password', 'clientId'])('bounds credential field %s', (field) => {
    expect(OAuthPassword.schema.safeParse({ ...secrets, [field]: 'x'.repeat(4097) }).success).toBe(
      false
    );
  });

  it('accepts a token request without a client ID', () => {
    const { tokenUrl, username, password } = secrets;
    expect(OAuthPassword.schema.safeParse({ tokenUrl, username, password }).success).toBe(true);
  });

  it('accepts an optional PEM CA certificate and verification mode', () => {
    expect(
      OAuthPassword.schema.safeParse({
        ...secrets,
        caCert: '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----',
        verificationMode: 'certificate',
      }).success
    ).toBe(true);
    expect(OAuthPassword.schema.safeParse({ ...secrets, verificationMode: 'off' }).success).toBe(
      false
    );
  });

  describe('configure', () => {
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
  });
});
