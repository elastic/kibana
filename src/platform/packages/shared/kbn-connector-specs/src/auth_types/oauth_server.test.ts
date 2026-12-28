/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { InternalAxiosRequestConfig } from 'axios';
import axios from 'axios';
import { OAuth } from './oauth_server';

const secrets = {
  tokenUrl: 'https://identity.example.com/token',
  clientId: 'client',
  clientSecret: 'client-secret',
};
const caCert = '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----';
const ca = Buffer.from(caCert, 'utf8');

describe('OAuth (client credentials, server)', () => {
  const createContext = () => {
    const getToken = jest.fn().mockResolvedValue('Bearer token');
    const ctx = {
      getToken,
      getCustomHostSettings: jest.fn(),
      logger: { debug: jest.fn(), warn: jest.fn() },
      proxySettings: undefined,
      sslSettings: {},
    } as unknown as Parameters<typeof OAuth.configure>[0];
    return { ctx, getToken };
  };

  const configure = async (extra: Record<string, unknown>) => {
    const { ctx, getToken } = createContext();
    const adapter = jest.fn(async (config: InternalAxiosRequestConfig) => ({
      data: {},
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    }));
    const configured = await OAuth.configure(ctx, axios.create({ adapter }), {
      ...OAuth.schema.parse(secrets),
      ...extra,
    } as Parameters<typeof OAuth.configure>[2]);
    return { adapter, configured, getToken };
  };

  it('sends the CA certificate and verification mode with the token request', async () => {
    const { getToken, configured } = await configure({ caCert, verificationMode: 'certificate' });
    expect(getToken).toHaveBeenCalledWith(
      expect.objectContaining({ sslOverrides: { verificationMode: 'certificate', ca } })
    );
    expect(configured.defaults.headers.common.Authorization).toBe('Bearer token');
  });

  it('uses the CA certificate and verification mode for the API calls', async () => {
    const { adapter, configured } = await configure({ caCert, verificationMode: 'none' });
    await configured.get('https://api.example.com/users');
    expect(adapter.mock.calls[0][0].httpsAgent.options).toMatchObject({
      ca,
      rejectUnauthorized: false,
    });
  });

  it('sends the CA certificate and verification mode when only the headers are requested', async () => {
    const { ctx, getToken } = createContext();
    await OAuth.getAuthHeaders?.(ctx, { ...secrets, caCert, verificationMode: 'certificate' });
    expect(getToken).toHaveBeenCalledWith(
      expect.objectContaining({ sslOverrides: { verificationMode: 'certificate', ca } })
    );
  });

  it('changes no TLS settings when no CA certificate or verification mode is set', async () => {
    const { adapter, configured, getToken } = await configure({});
    expect(getToken.mock.calls[0][0]).not.toHaveProperty('sslOverrides');
    await configured.get('https://api.example.com/users');
    expect(adapter.mock.calls[0][0].httpsAgent).toBeUndefined();
  });
});
