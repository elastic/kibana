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
import { TenableApiKeysAuth } from './tenable_api_keys';

const mockAuthContext: AuthContext = {
  getCustomHostSettings: () => undefined,
  getToken: async () => null,
  logger: loggerMock.create(),
  sslSettings: {},
};

const ACCESS_KEY = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2';
const SECRET_KEY = 'f0e9d8c7b6a5f4e3d2c1b0a9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a1f0e9';
const HEADER = `accessKey=${ACCESS_KEY};secretKey=${SECRET_KEY}`;

describe('TenableApiKeysAuth', () => {
  const { schema } = TenableApiKeysAuth;

  it('sets one X-ApiKeys header from the two keys and no Authorization header', async () => {
    const instance = axios.create();
    await TenableApiKeysAuth.configure(mockAuthContext, instance, {
      accessKey: ACCESS_KEY,
      secretKey: SECRET_KEY,
    });
    expect(instance.defaults.headers.common['X-ApiKeys']).toBe(HEADER);
    expect(instance.defaults.headers.common.Authorization).toBeUndefined();
  });

  it('returns the same header from getAuthHeaders', async () => {
    const { getAuthHeaders } = TenableApiKeysAuth;
    if (!getAuthHeaders) throw new Error('TenableApiKeysAuth.getAuthHeaders is not defined');
    await expect(
      getAuthHeaders(mockAuthContext, { accessKey: ACCESS_KEY, secretKey: SECRET_KEY })
    ).resolves.toEqual({ 'X-ApiKeys': HEADER });
  });

  it('trims the keys', () => {
    expect(schema.parse({ accessKey: ` ${ACCESS_KEY} `, secretKey: SECRET_KEY })).toEqual({
      accessKey: ACCESS_KEY,
      secretKey: SECRET_KEY,
    });
  });

  it.each([
    ['an empty access key', { accessKey: '', secretKey: SECRET_KEY }, 'Access Key is required.'],
    ['an empty secret key', { accessKey: ACCESS_KEY, secretKey: ' ' }, 'Secret Key is required.'],
    [
      'a key with a semicolon',
      { accessKey: `${ACCESS_KEY};x=y`, secretKey: SECRET_KEY },
      'no spaces, semicolons or equals signs',
    ],
    [
      'a key with a line break',
      { accessKey: ACCESS_KEY, secretKey: `${SECRET_KEY}\r\nX-Other: 1` },
      'no spaces, semicolons or equals signs',
    ],
    ['a key over 128 characters', { accessKey: 'a'.repeat(129), secretKey: SECRET_KEY }, 'Too big'],
  ])('rejects %s', (_name, value, message) => {
    const result = schema.safeParse(value);
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.message).join(' ')).toContain(message);
  });

  it('marks both keys sensitive and shows the secret key as a password', () => {
    const { accessKey, secretKey } = schema.shape;
    expect(accessKey.meta()).toMatchObject({ label: 'Access Key', sensitive: true });
    expect(secretKey.meta()).toMatchObject({
      label: 'Secret Key',
      sensitive: true,
      widget: 'password',
    });
  });
});
