/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { generateKeyPairSync, webcrypto } from 'crypto';
import axios from 'axios';
import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios';
import { GCP_TOKEN_URL, getGcpAccessToken, getGcpIdToken } from './gcp_jwt_helpers';

// The jsdom environment has no Web Crypto, which signs the JWT.
if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PRIVATE_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const CLIENT_EMAIL = 'sa@my-project.iam.gserviceaccount.com';

const createClient = (status: number, body: Record<string, unknown>) => {
  const requests: InternalAxiosRequestConfig[] = [];
  const adapter: AxiosAdapter = async (config) => {
    requests.push(config);
    return { status, statusText: '', headers: {}, config, data: JSON.stringify(body) };
  };
  const client = axios.create({ adapter });
  client.defaults.headers.common.Authorization = 'Bearer connector-access-token';
  return { client, requests };
};

describe('gcp_jwt_helpers', () => {
  it("exchanges the JWT through the connector's client, without its access token", async () => {
    const { client, requests } = createClient(200, { access_token: 'ya29.token', expires_in: 60 });

    const { accessToken } = await getGcpAccessToken(CLIENT_EMAIL, PRIVATE_KEY, 'scope-a', client);

    expect(accessToken).toBe('ya29.token');
    expect(requests).toHaveLength(1);
    const [{ url, method, headers, data }] = requests;
    expect(`${method} ${url}`).toBe(`post ${GCP_TOKEN_URL}`);
    // Headers set to false are left out of what's sent.
    expect(headers.toJSON()).not.toHaveProperty('Authorization');
    expect(headers['Content-Type']).toBe('application/x-www-form-urlencoded');
    expect(new URLSearchParams(data).get('grant_type')).toBe(
      'urn:ietf:params:oauth:grant-type:jwt-bearer'
    );
  });

  it('asks for an ID token for the target audience', async () => {
    const { client, requests } = createClient(200, { id_token: 'id-token' });

    await expect(
      getGcpIdToken(CLIENT_EMAIL, PRIVATE_KEY, 'https://fn.a.run.app', client)
    ).resolves.toBe('id-token');

    const [, payload] = new URLSearchParams(requests[0].data).get('assertion')?.split('.') ?? [];
    expect(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))).toEqual(
      expect.objectContaining({ target_audience: 'https://fn.a.run.app' })
    );
  });

  it('reports the status and body of a rejected exchange', async () => {
    const { client } = createClient(400, { error: 'invalid_grant' });

    await expect(getGcpAccessToken(CLIENT_EMAIL, PRIVATE_KEY, 'scope-a', client)).rejects.toThrow(
      'Failed to exchange JWT for token (400): {"error":"invalid_grant"}'
    );
  });
});
