/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  API,
  ctx,
  httpError,
  inputError,
  MD5,
  mockClient,
  ok,
  parse,
  run,
  sent,
  SHA1,
  SHA256,
  UPLOAD_URL,
} from './test_helpers';

describe('getAccountFeatures', () => {
  it('returns the result member of GET /public/accounts', async () => {
    const result = { features: [{ name: 'hunting', remaining: 10 }] };
    mockClient.request.mockResolvedValueOnce(ok(result));
    await expect(run('getAccountFeatures')).resolves.toEqual({ features: result });
    expect(sent()).toEqual([{ method: 'GET', url: `${API}/public/accounts` }]);
  });
});

describe('searchHash', () => {
  it('sends the hash type from the length, the hash and the connector community', async () => {
    const artifact = { sha256: SHA256, polyscore: 0.98, detections: { malicious: 20 } };
    mockClient.request.mockResolvedValueOnce(ok([artifact], { has_more: false }));
    await expect(run('searchHash', { hash: SHA256 })).resolves.toEqual({
      found: true,
      artifacts: [artifact],
    });
    expect(sent()).toEqual([
      {
        method: 'GET',
        url: `${API}/search/hash/sha256`,
        params: { hash: SHA256, community: 'default' },
      },
    ]);
  });

  it('uses sha1 and md5 path segments and the input community over the setting', async () => {
    (ctx as { config: Record<string, unknown> }).config = { community: 'private' };
    mockClient.request.mockResolvedValue(ok([]));
    await run('searchHash', { hash: SHA1 });
    await run('searchHash', { hash: MD5, community: 'default' });
    expect(sent().map(({ url, params }) => [url, params.community])).toEqual([
      [`${API}/search/hash/sha1`, 'private'],
      [`${API}/search/hash/md5`, 'default'],
    ]);
  });

  it('returns found false on a 404, an empty result and an empty body', async () => {
    mockClient.request
      .mockRejectedValueOnce(httpError(404))
      .mockResolvedValueOnce(ok([]))
      .mockResolvedValueOnce({ data: '' });
    const none = { found: false, artifacts: [] };
    await expect(run('searchHash', { hash: SHA256 })).resolves.toEqual(none);
    await expect(run('searchHash', { hash: SHA256 })).resolves.toEqual(none);
    await expect(run('searchHash', { hash: SHA256 })).resolves.toEqual(none);
  });

  it('throws any other failure as the original error', async () => {
    const error = httpError(400, { status: 'error', errors: { code: 'AMBIGUOUS_HASH' } });
    mockClient.request.mockRejectedValueOnce(error);
    await expect(run('searchHash', { hash: MD5 })).rejects.toBe(error);
  });

  it('accepts 32, 40 and 64 hex characters after trimming and rejects other lengths', () => {
    expect(parse('searchHash', { hash: ` ${SHA256} ` }).data).toEqual({ hash: SHA256 });
    expect(parse('searchHash', { hash: MD5.toUpperCase() }).success).toBe(true);
    for (const hash of ['a'.repeat(63), 'g'.repeat(64), '', '   ']) {
      expect(inputError('searchHash', { hash })).toBe(
        'hash must be a sha256 (64 hex), sha1 (40 hex) or md5 (32 hex) value'
      );
    }
    expect(parse('searchHash', {}).success).toBe(false);
    expect(parse('searchHash', { hash: SHA256, community: 'other' }).success).toBe(false);
  });
});

describe('searchHash and searchUrl', () => {
  it('remove the pre-signed upload link from every returned record', async () => {
    const record = { id: '1', sha256: SHA256, polyscore: 0.98 };
    mockClient.request.mockResolvedValue(ok([{ ...record, upload_url: UPLOAD_URL }]));
    const results = [
      await run('searchHash', { hash: SHA256 }),
      await run('searchUrl', { url: 'https://example.com/' }),
    ];
    for (const result of results) {
      expect(result).toEqual({ found: true, artifacts: [record] });
      expect(JSON.stringify(result)).not.toContain('Signature');
    }
  });
});

describe('searchUrl', () => {
  it('sends the URL and the community, and returns found false on a 404', async () => {
    mockClient.request
      .mockResolvedValueOnce(ok([{ id: '1' }], { has_more: true }))
      .mockRejectedValueOnce(httpError(404));
    await expect(run('searchUrl', { url: 'https://example.com/a?b=c' })).resolves.toEqual({
      found: true,
      artifacts: [{ id: '1' }],
    });
    await expect(run('searchUrl', { url: 'https://example.com/' })).resolves.toEqual({
      found: false,
      artifacts: [],
    });
    expect(sent()[0]).toEqual({
      method: 'GET',
      url: `${API}/search/url`,
      params: { url: 'https://example.com/a?b=c', community: 'default' },
    });
  });

  it('rejects a value that is not a URL', () => {
    expect(parse('searchUrl', { url: 'not a url' }).success).toBe(false);
    expect(parse('searchUrl', {}).success).toBe(false);
  });
});

describe('searchIoc', () => {
  it('maps the indicators, sends withArtifacts as 1 or 0 and returns one page', async () => {
    mockClient.request.mockResolvedValue(ok([SHA256], { has_more: true, offset: 'enc-offset' }));
    await expect(
      run('searchIoc', { ip: '203.0.113.7', withArtifacts: true, limit: 5, offset: 'prev' })
    ).resolves.toEqual({ results: [SHA256], hasMore: true, offset: 'enc-offset' });
    await run('searchIoc', { ttp: 'T1059.001', withArtifacts: false });
    expect(sent().map(({ params }) => params)).toEqual([
      { ip: '203.0.113.7', with_artifacts: 1, limit: 5, offset: 'prev', community: 'default' },
      { ttp: 'T1059.001', with_artifacts: 0, limit: 25, community: 'default' },
    ]);
    expect(sent()[0].url).toBe(`${API}/ioc/search`);
  });

  it('sends the input community over the connector setting', async () => {
    (ctx as { config: Record<string, unknown> }).config = { community: 'private' };
    mockClient.request.mockResolvedValue(ok([]));
    await run('searchIoc', { domain: 'example.com' });
    await run('searchIoc', { domain: 'example.com', community: 'default' });
    expect(sent().map(({ params }) => params.community)).toEqual(['private', 'default']);
    expect(parse('searchIoc', { domain: 'example.com', community: 'other' }).success).toBe(false);
  });

  it.each([
    ['searchIoc', { domain: 'example.com' }],
    ['searchMetadata', { query: 'a:b' }],
  ])('%s treats an empty answer as the empty list', async (name, input) => {
    mockClient.request.mockResolvedValueOnce({ data: '' });
    await expect(run(name, input)).resolves.toEqual({ results: [], hasMore: false, offset: null });
  });

  it('needs at least one indicator and checks each format', () => {
    expect(inputError('searchIoc', { withArtifacts: true })).toBe(
      'Give at least one of ip, domain, imphash or ttp'
    );
    expect(parse('searchIoc', { ip: '2001:db8::1' }).success).toBe(true);
    expect(parse('searchIoc', { ip: '203.0.113' }).success).toBe(false);
    // the longest IPv6 form (45 characters) is accepted, one more character is not
    const longest = '0000:0000:0000:0000:0000:ffff:255.255.255.255';
    expect(parse('searchIoc', { ip: longest }).success).toBe(true);
    expect(parse('searchIoc', { ip: `${longest}0` }).success).toBe(false);
    expect(inputError('searchIoc', { imphash: 'z'.repeat(32) })).toBe(
      'imphash must be 32 hex characters'
    );
    expect(inputError('searchIoc', { ttp: 'T105' })).toBe('ttp must look like T1059 or T1059.001');
    for (const limit of [1, 100]) {
      expect(parse('searchIoc', { domain: 'example.com', limit }).success).toBe(true);
    }
    for (const limit of [0, 101, 1.5]) {
      expect(parse('searchIoc', { domain: 'example.com', limit }).success).toBe(false);
    }
  });
});

describe('searchMetadata', () => {
  it('asks for 25 results when no limit is set', async () => {
    mockClient.request.mockResolvedValueOnce(ok([]));
    await run('searchMetadata', { query: 'a:b' });
    expect(sent()[0].params.limit).toBe(25);
  });

  it('sends query, include, exclude and the paging inputs', async () => {
    mockClient.request.mockResolvedValueOnce(ok([{ sha256: SHA256 }], { has_more: false }));
    await expect(
      run('searchMetadata', {
        query: 'polyunite.malware_family:Emotet',
        include: 'hash',
        exclude: 'scan',
        limit: 2,
      })
    ).resolves.toEqual({ results: [{ sha256: SHA256 }], hasMore: false, offset: null });
    expect(sent()).toEqual([
      {
        method: 'GET',
        url: `${API}/search/metadata/query`,
        params: {
          query: 'polyunite.malware_family:Emotet',
          include: 'hash',
          exclude: 'scan',
          limit: 2,
        },
      },
    ]);
  });

  it('requires a non-blank query', () => {
    expect(parse('searchMetadata', {}).success).toBe(false);
    expect(parse('searchMetadata', { query: '   ' }).success).toBe(false);
  });
});

describe('getIocsByHash', () => {
  it('reads the indicators of a sample by hash type and hash', async () => {
    const iocs = { ips: ['203.0.113.7'], domains: [], ttps: ['T1059'] };
    mockClient.request.mockResolvedValueOnce(ok(iocs));
    await expect(run('getIocsByHash', { hash: SHA1, community: 'private' })).resolves.toEqual({
      iocs,
    });
    expect(sent()).toEqual([
      { method: 'GET', url: `${API}/ioc/sha1/${SHA1}`, params: { community: 'private' } },
    ]);
  });
});

describe('downloadArtifact', () => {
  it('returns the file as base64 with its size', async () => {
    mockClient.request.mockResolvedValueOnce({
      data: Buffer.from('MZ-sample'),
    });
    await expect(run('downloadArtifact', { hash: SHA256 })).resolves.toEqual({
      contentBase64: Buffer.from('MZ-sample').toString('base64'),
      size: 9,
    });
    expect(sent()).toEqual([
      {
        method: 'GET',
        url: `${API}/consumer/download/sha256/${SHA256}`,
        params: { community: 'default' },
        responseType: 'arraybuffer',
      },
    ]);
  });

  it('reports a failure by its status only, without the signed storage link of the error', async () => {
    const url = 'https://s3.example/x?X-Amz-Signature=secret';
    mockClient.request
      .mockRejectedValueOnce(Object.assign(httpError(404), { message: url, config: { url } }))
      .mockRejectedValueOnce(Object.assign(new Error('socket hang up'), { config: { url } }));
    const errors = [
      await run('downloadArtifact', { hash: SHA256 }).catch((e) => e),
      await run('downloadArtifact', { hash: SHA256 }).catch((e) => e),
    ];
    expect(errors.map((e) => e.message)).toEqual([
      'downloadArtifact: the download failed (status 404)',
      'downloadArtifact: the download failed (status none)',
    ]);
    expect(errors.every((e) => !JSON.stringify(e).includes('Signature') && !e.cause)).toBe(true);
  });
});
