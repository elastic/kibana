/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API, describeLeanCases, httpError, mockClient, ok, parse, run } from './test_helpers';

const LEAKED_PASSWORD = 'Winter2026!';
const LEAKED_HASH = '5baa61e4c9b93f3f0682250b6cf8331b7ee68fd8';
const LEAKED_COOKIE = '3a2d5f8b-9e4c-4a1d-b8f9-c6e7d8f9a0b1';

const lookupResponse = {
  identities: [
    {
      identity: { subjects: ['jane@example.com'] },
      count: 1,
      credentials: [
        {
          subject: 'jane@example.com',
          malware_family: { name: 'RedLine' },
          first_downloaded: '2026-01-02T00:00:00Z',
          exposed_secret: {
            type: 'Password',
            effectively_clear: true,
            hashes: [{ algorithm: 'SHA1', hash: LEAKED_HASH }],
            details: { clear_text_value: LEAKED_PASSWORD },
          },
          cookies: [{ dns: '.example.com', name: 'session_id', value: LEAKED_COOKIE }],
        },
      ],
    },
  ],
  count: 1,
  next_offset: 'n2',
};

describe('searchIdentityCredentials', () => {
  it('searches by domain with the filters and returns the vendor page', async () => {
    const page = { identities: ['jane@example.com'], count: 1, next_offset: 'n2' };
    mockClient.post.mockResolvedValue(ok(page));

    const result = await run('searchIdentityCredentials', {
      domains: ['example.com'],
      domain_types: ['Email', 'Authorization'],
      latest_downloaded_gte: '2026-01-01T00:00:00Z',
      limit: 100,
      offset: 'n1',
    });

    expect(mockClient.post).toHaveBeenCalledWith(`${API}/identity/credentials/search`, {
      domains: ['example.com'],
      domain_types: ['Email', 'Authorization'],
      filter: { latest_downloaded_gte: '2026-01-01T00:00:00Z' },
      limit: 100,
      offset: 'n1',
    });
    expect(result).toEqual(page);
  });

  it('accepts a limit of 1000 and rejects 1001', () => {
    expect(
      parse('searchIdentityCredentials', { domains: ['example.com'], limit: 1000 }).success
    ).toBe(true);
    expect(
      parse('searchIdentityCredentials', { domains: ['example.com'], limit: 1001 }).success
    ).toBe(false);
  });

  it('accepts a download time with a UTC offset', () => {
    const base = { domains: ['example.com'] };
    expect(
      parse('searchIdentityCredentials', {
        ...base,
        latest_downloaded_gte: '2026-01-01T00:00:00+02:00',
      }).success
    ).toBe(true);
    expect(
      parse('searchIdentityCredentials', { ...base, latest_downloaded_gte: '2026-01-01 00:00' })
        .success
    ).toBe(false);
  });

  it('removes leaked secret values from a domain search answer too', async () => {
    const login = { login: 'jdoe', domain: 'example.com' };
    const [withSecrets] = lookupResponse.identities;
    mockClient.post.mockResolvedValue(
      ok({ identities: ['jane@example.com', login, withSecrets], count: 3 })
    );

    const result = await run('searchIdentityCredentials', { domains: ['example.com'] });

    const text = JSON.stringify(result);
    expect(text).not.toContain(LEAKED_PASSWORD);
    expect(text).not.toContain(LEAKED_HASH);
    expect(text).not.toContain(LEAKED_COOKIE);
    expect(result).toEqual({
      identities: [
        'jane@example.com',
        login,
        {
          identity: { subjects: ['jane@example.com'] },
          count: 1,
          credentials: [
            {
              subject: 'jane@example.com',
              malware_family: { name: 'RedLine' },
              first_downloaded: '2026-01-02T00:00:00Z',
              exposed_secret: { type: 'Password', effectively_clear: true },
              cookies: [{ dns: '.example.com', name: 'session_id' }],
            },
          ],
        },
      ],
      count: 3,
    });
  });

  it('looks up an email address as a subject and removes every leaked secret value', async () => {
    mockClient.post.mockResolvedValue(ok(lookupResponse));

    const result = await run('searchIdentityCredentials', { identity: 'jane@example.com' });

    expect(mockClient.post).toHaveBeenCalledWith(`${API}/identity/credentials/lookup`, {
      subjects: ['jane@example.com'],
    });
    expect(result).toEqual({
      ...lookupResponse,
      identities: [
        {
          ...lookupResponse.identities[0],
          credentials: [
            {
              subject: 'jane@example.com',
              malware_family: { name: 'RedLine' },
              first_downloaded: '2026-01-02T00:00:00Z',
              exposed_secret: { type: 'Password', effectively_clear: true },
              cookies: [{ dns: '.example.com', name: 'session_id' }],
            },
          ],
        },
      ],
    });
    const serialized = JSON.stringify(result);
    [LEAKED_PASSWORD, LEAKED_HASH, LEAKED_COOKIE].forEach((secret) =>
      expect(serialized).not.toContain(secret)
    );
  });

  it('looks up a username with its domain as a login subject', async () => {
    mockClient.post.mockResolvedValue(ok({ identities: [], count: 0 }));

    await run('searchIdentityCredentials', { identity: 'jdoe', identityDomain: 'example.com' });

    expect(mockClient.post).toHaveBeenCalledWith(`${API}/identity/credentials/lookup`, {
      subjects_login: [{ login: 'jdoe', domain: 'example.com' }],
    });
  });

  it.each([
    [{}, false],
    [{ domains: ['example.com'], identity: 'jane@example.com' }, false],
    [{ identity: 'jdoe' }, false],
    [{ domains: ['example.com'], identityDomain: 'example.com' }, false],
    [{ identity: 'jane@example.com', domain_types: ['Email'] }, false],
    [{ domains: Array.from({ length: 101 }, (_, i) => `d${i}.example.com`) }, false],
    [{ domains: ['example.com'], organization_id: 'org-1' }, false],
    [{ domains: ['example.com'], organization_id: 'uhash:3yVnTCSQWU' }, true],
  ])('validates %j', (input, valid) => {
    expect(parse('searchIdentityCredentials', input).success).toBe(valid);
  });

  it('throws the vendor error, including a text/plain body', async () => {
    mockClient.post.mockRejectedValue(httpError(401, 'The supplied authentication is invalid'));

    await expect(
      run('searchIdentityCredentials', { identity: 'jane@example.com' })
    ).rejects.toMatchObject({
      response: { status: 401, data: 'The supplied authentication is invalid' },
    });
  });
});

// The generated cases passed a string for domains; the action takes an array of domains.
describeLeanCases('searchIdentityCredentials', [
  { input: { domains: ['example.com'] }, valid: true },
  {
    input: { domains: ['example.com'], domain_types: ['__not_in_enum__'] },
    valid: false,
  },
  {
    // 101 characters, one over the 100 the lookup accepts.
    input: { identity: `${'x'.repeat(96)}@x.io` },
    valid: false,
  },
  {
    input: { domains: ['example.com'], limit: 'not-a-number' },
    valid: false,
  },
]);
