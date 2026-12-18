/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import axios, { type InternalAxiosRequestConfig } from 'axios';
import { loggerMock } from '@kbn/logging-mocks';
import type { AuthContext } from '../connector_spec';
import { TenableScApiKeysAuth } from './tenable_sc_api_keys_server';

const mockAuthContext: AuthContext = {
  getCustomHostSettings: () => undefined,
  getToken: async () => null,
  logger: loggerMock.create(),
  sslSettings: {},
};

describe('TenableScApiKeysAuth', () => {
  it('declares two required sensitive keys and the optional TLS fields', () => {
    const { schema } = TenableScApiKeysAuth;
    expect(TenableScApiKeysAuth.id).toBe('tenable_sc_api_keys');
    expect(Object.keys(schema.shape)).toEqual([
      'accessKey',
      'secretKey',
      'caCert',
      'verificationMode',
    ]);
    expect(schema.safeParse({ accessKey: 'a', secretKey: 'b' }).success).toBe(true);
    expect(schema.safeParse({ accessKey: ' ', secretKey: 'b' }).success).toBe(false);
    expect(schema.safeParse({ accessKey: 'a', secretKey: '' }).success).toBe(false);
  });

  it('sends both keys in the x-apikey header in the documented form', async () => {
    const axiosInstance = axios.create();

    await TenableScApiKeysAuth.configure(mockAuthContext, axiosInstance, {
      accessKey: 'canary-access-0001',
      secretKey: 'canary-secret-0001',
      verificationMode: 'full',
    });

    expect(axiosInstance.defaults.headers.common['x-apikey']).toBe(
      'accesskey=canary-access-0001; secretkey=canary-secret-0001;'
    );
    expect(axiosInstance.defaults.headers.common.Authorization).toBeUndefined();
  });

  it('applies the uploaded CA certificate to the HTTPS agent', async () => {
    const axiosInstance = axios.create();
    const caCert = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n';

    await TenableScApiKeysAuth.configure(mockAuthContext, axiosInstance, {
      accessKey: 'a',
      secretKey: 'b',
      caCert,
      verificationMode: 'certificate',
    });

    let sentConfig: InternalAxiosRequestConfig | undefined;
    axiosInstance.defaults.adapter = async (config) => {
      sentConfig = config;
      return { status: 200, statusText: 'OK', data: {}, headers: {}, config };
    };
    await axiosInstance.get('https://sc.example.com/rest/currentUser');

    const agentOptions = (sentConfig?.httpsAgent as { options?: { ca?: Buffer } })?.options;
    expect(agentOptions?.ca?.toString('utf8')).toBe(caCert);
    expect(sentConfig?.headers['x-apikey']).toBe('accesskey=a; secretkey=b;');
  });
});
