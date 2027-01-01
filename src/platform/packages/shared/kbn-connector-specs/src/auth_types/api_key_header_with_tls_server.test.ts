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
import { getSchemaForAuthType } from '../lib/get_schema_for_auth_type';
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

  it("accepts only the spec's header when the spec sets one", () => {
    const { schema } = getSchemaForAuthType({
      type: 'api_key_header_with_tls',
      defaults: { headerField: 'X-PAN-KEY' },
    });
    const secrets = { authType: 'api_key_header_with_tls', apiKey: 'k' };
    expect(schema.parse(secrets).headerField).toBe('X-PAN-KEY');
    expect(schema.safeParse({ ...secrets, headerField: 'X-PAN-KEY' }).success).toBe(true);
    for (const headerField of ['Host', 'Cookie', 'Content-Length', 'Authorization', '']) {
      expect(schema.safeParse({ ...secrets, headerField }).success).toBe(false);
    }
  });

  it('keeps the spec defaults of the TLS fields', () => {
    const defaults = { caCert: 'spec-ca', verificationMode: 'certificate' };
    const { schema } = getSchemaForAuthType({ type: 'api_key_header_with_tls', defaults });
    const secrets = { authType: 'api_key_header_with_tls', apiKey: 'k' };
    expect(schema.parse(secrets)).toEqual({ ...secrets, ...defaults });
    expect(schema.parse({ ...secrets, verificationMode: 'full' }).verificationMode).toBe('full');
  });

  it('has no header field when the spec sets none, so the key goes in Authorization', () => {
    const { schema } = getSchemaForAuthType('api_key_header_with_tls');
    const parsed = schema.parse({
      authType: 'api_key_header_with_tls',
      apiKey: 'k',
      headerField: 'Host',
    });
    expect(parsed).not.toHaveProperty('headerField');
    expect(parsed).toMatchObject({ apiKey: 'k' });
  });
});
