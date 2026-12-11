/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import { fetch as undiciFetch } from 'undici';
import {
  WorkloadIdentityClient,
  WorkloadIdentityRequestError,
  resolveTokenEndpoint,
} from './workload_identity_client';

jest.mock('undici', () => ({
  Agent: jest.fn().mockImplementation(() => ({})),
  fetch: jest.fn(),
}));

jest.mock('@kbn/server-http-tools', () => ({
  sslSchema: { validate: (value: unknown) => value },
  SslConfig: jest.fn().mockImplementation((value: Record<string, unknown>) => ({
    certificate: value.certificate,
    key: value.key,
    certificateAuthorities: value.certificateAuthorities,
  })),
}));

const mockedFetch = undiciFetch as jest.MockedFunction<typeof undiciFetch>;

const config = {
  issuer_url: 'https://workload-identity-issuer-internal.eu-west-1.aws.svc.qa.elastic.cloud',
  ssl: { certificate: '/certs/tls.crt', key: '/certs/tls.key' },
};

const tokenResponse = (expiresInSec: number, token = 'jwt') =>
  ({
    ok: true,
    status: 200,
    headers: new Map([['content-length', '64']]),
    text: async () =>
      JSON.stringify({ token, expires_at: Math.floor(Date.now() / 1000) + expiresInSec }),
  }) as unknown as Awaited<ReturnType<typeof undiciFetch>>;

const errorResponse = (status: number, body: unknown) =>
  ({
    ok: false,
    status,
    headers: new Map(),
    text: async () => JSON.stringify(body),
  }) as unknown as Awaited<ReturnType<typeof undiciFetch>>;

describe('resolveTokenEndpoint', () => {
  it('appends /token and strips trailing slashes', () => {
    expect(resolveTokenEndpoint('https://issuer.example/')).toBe('https://issuer.example/token');
    expect(resolveTokenEndpoint('https://issuer.example/base/')).toBe(
      'https://issuer.example/base/token'
    );
  });

  it('rejects non-https, query strings and fragments', () => {
    expect(() => resolveTokenEndpoint('http://issuer.example')).toThrow('must use https');
    expect(() => resolveTokenEndpoint('https://issuer.example/?x=1')).toThrow('query or fragment');
    expect(() => resolveTokenEndpoint('https://issuer.example/#f')).toThrow('query or fragment');
    expect(() => resolveTokenEndpoint('nope')).toThrow('not a valid URL');
  });
});

describe('WorkloadIdentityClient', () => {
  beforeEach(() => {
    mockedFetch.mockReset();
  });

  it('posts the audience to the token endpoint and returns the token with its expiry', async () => {
    mockedFetch.mockResolvedValueOnce(tokenResponse(3600));
    const client = new WorkloadIdentityClient(config, loggerMock.create());

    const { token, expiresAt } = await client.getToken('sts.amazonaws.com');

    expect(token).toBe('jwt');
    expect(expiresAt).toBeGreaterThan(Date.now() + 3_500_000);
    const [url, init] = mockedFetch.mock.calls[0];
    expect(url).toBe(`${config.issuer_url}/token`);
    expect(init).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ aud: 'sts.amazonaws.com' }),
      headers: { 'content-type': 'application/json', accept: 'application/json' },
    });
  });

  it('caches per audience and shares one in-flight request', async () => {
    mockedFetch.mockResolvedValue(tokenResponse(3600));
    const client = new WorkloadIdentityClient(config, loggerMock.create());

    await Promise.all([client.getToken('sts.amazonaws.com'), client.getToken('sts.amazonaws.com')]);
    await client.getToken('sts.amazonaws.com');
    await client.getToken('other');

    expect(mockedFetch).toHaveBeenCalledTimes(2);
  });

  it('refreshes a token that expires within a minute', async () => {
    mockedFetch
      .mockResolvedValueOnce(tokenResponse(30, 'short'))
      .mockResolvedValueOnce(tokenResponse(3600, 'fresh'));
    const client = new WorkloadIdentityClient(config, loggerMock.create());

    expect((await client.getToken('aud')).token).toBe('short');
    expect((await client.getToken('aud')).token).toBe('fresh');
  });

  it('retries 5xx and network failures but not 4xx', async () => {
    mockedFetch
      .mockResolvedValueOnce(errorResponse(503, { error: 'keys_not_ready' }))
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(tokenResponse(3600));
    const client = new WorkloadIdentityClient(config, loggerMock.create());

    await expect(client.getToken('aud')).resolves.toMatchObject({ token: 'jwt' });
    expect(mockedFetch).toHaveBeenCalledTimes(3);

    mockedFetch.mockReset();
    mockedFetch.mockResolvedValueOnce(
      errorResponse(401, { error: 'unauthorized', error_description: 'xfcc_missing' })
    );
    await expect(client.getToken('denied')).rejects.toThrow(
      new WorkloadIdentityRequestError(
        'issuer answered 401: xfcc_missing',
        false,
        401,
        'unauthorized'
      )
    );
    expect(mockedFetch).toHaveBeenCalledTimes(1);
  });

  it('rejects an unexpected token body', async () => {
    mockedFetch.mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Map(),
      text: async () => JSON.stringify({ token: 'jwt' }),
    } as unknown as Awaited<ReturnType<typeof undiciFetch>>);
    const client = new WorkloadIdentityClient(config, loggerMock.create());

    await expect(client.getToken('aud')).rejects.toThrow('unexpected token response');
  });
});
