/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import axios from 'axios';
import { loggerMock } from '@kbn/logging-mocks';
import type { AuthContext } from '../connector_spec';
import { ApiKeyHeaderWithTlsAuth } from './api_key_header_with_tls_server';

const mockAuthContext: AuthContext = {
  getCustomHostSettings: () => undefined,
  getToken: async () => null,
  logger: loggerMock.create(),
  sslSettings: {},
};

describe('ApiKeyHeaderWithTlsAuth', () => {
  it('sets Authorization to the raw API key without a Bearer prefix', async () => {
    const axiosInstance = axios.create();

    const { configure } = ApiKeyHeaderWithTlsAuth;
    if (!configure) {
      throw new Error('ApiKeyHeaderWithTlsAuth.configure is not defined');
    }

    await configure(mockAuthContext, axiosInstance, {
      apiKey: 'misp-automation-key',
      verificationMode: 'none',
    });

    expect(axiosInstance.defaults.headers.common.Authorization).toBe('misp-automation-key');
  });

  it('sends the raw API key in the header that headerField names, and no Authorization', async () => {
    const axiosInstance = axios.create();

    const { configure } = ApiKeyHeaderWithTlsAuth;
    if (!configure) {
      throw new Error('ApiKeyHeaderWithTlsAuth.configure is not defined');
    }

    await configure(mockAuthContext, axiosInstance, {
      apiKey: 'pan-os-key',
      headerField: 'X-PAN-KEY',
      verificationMode: 'certificate',
    });

    expect(axiosInstance.defaults.headers.common['X-PAN-KEY']).toBe('pan-os-key');
    expect(axiosInstance.defaults.headers.common.Authorization).toBeUndefined();
  });

  it('accepts a header name of letters, digits and hyphens only', () => {
    const { schema } = ApiKeyHeaderWithTlsAuth;
    expect(schema.safeParse({ apiKey: 'k', headerField: 'X-PAN-KEY' }).success).toBe(true);
    expect(schema.safeParse({ apiKey: 'k' }).success).toBe(true);
    for (const headerField of ['X PAN KEY', 'X-PAN-KEY\r\nHost: evil', '', 'X:Key']) {
      expect(schema.safeParse({ apiKey: 'k', headerField }).success).toBe(false);
    }
  });
});
