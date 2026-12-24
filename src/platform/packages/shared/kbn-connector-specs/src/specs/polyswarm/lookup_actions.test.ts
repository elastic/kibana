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

const REFUSED =
  "PolySwarm refused the request (401/403): the API key is invalid, or your plan does not include this feature; run getAccountFeatures to check the key and see the plan's features and quotas";

describe('getAccountFeatures', () => {
  it('returns the result member of GET /public/accounts', async () => {
    const result = { features: [{ name: 'hunting', remaining: 10 }] };
    mockClient.request.mockResolvedValueOnce(ok(result));
    await expect(run('getAccountFeatures')).resolves.toEqual({ features: result });
    expect(sent()).toEqual([{ method: 'GET', url: `${API}/public/accounts` }]);
  });

  it.each([401, 403])(
    'names the action, a bad key or the plan, and getAccountFeatures on a %i',
    async (status) => {
      const error = Object.assign(httpError(status), {
        config: { headers: { Authorization: 'Bearer secret-key' } },
      });
      mockClient.request.mockRejectedValueOnce(error);
      const thrown = await run('getAccountFeatures').catch((e) => e);
      expect(thrown.message).toBe(`getAccountFeatures: ${REFUSED}`);
      expect(thrown.cause).toBeUndefined();
      expect(mockClient.request).toHaveBeenCalledTimes(1);
    }
  );

  it('throws another status unchanged', async () => {
    const error = httpError(500);
    mockClient.request.mockRejectedValueOnce(error);
    await expect(run('getAccountFeatures')).rejects.toBe(error);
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

  it('returns found false on a success answer without a result list and fails on a non-object answer', async () => {
    mockClient.request
      .mockResolvedValueOnce({ data: { status: 'OK' } })
      .mockResolvedValueOnce(ok(null))
      .mockResolvedValueOnce({ data: '<html>' });
    const none = { found: false, artifacts: [] };
    await expect(run('searchHash', { hash: SHA256 })).resolves.toEqual(none);
    await expect(run('searchHash', { hash: SHA256 })).resolves.toEqual(none);
    await expect(run('searchHash', { hash: SHA256 })).rejects.toThrow(
      'searchHash: PolySwarm answered without the list of results'
    );
  });

  it('throws a 200 answer that carries errors or the status error with the text PolySwarm sent', async () => {
    const answers = [
      { status: 'error', errors: 'Hash lookup is not available' },
      { status: 'OK', errors: { message: 'Quota reached' } },
      { status: 'error' },
      { status: 'OK', errors: 'Quota reached', result: [] },
    ];
    for (const data of answers) mockClient.request.mockResolvedValueOnce({ data });
    await expect(run('searchHash', { hash: SHA256 })).rejects.toThrow(
      'searchHash: PolySwarm answered with an error: Hash lookup is not available'
    );
    await expect(run('searchUrl', { url: 'https://example.com/' })).rejects.toThrow(
      'searchUrl: PolySwarm answered with an error: Quota reached'
    );
    await expect(run('searchHash', { hash: SHA256 })).rejects.toThrow(
      /^searchHash: PolySwarm answered with an error$/
    );
    await expect(run('searchHash', { hash: SHA256 })).rejects.toThrow(
      'searchHash: PolySwarm answered with an error: Quota reached'
    );
  });

  it('does not read an answer without a PolySwarm envelope as no record', async () => {
    mockClient.request.mockResolvedValue({ data: { message: 'Service unavailable' } });
    await expect(run('searchHash', { hash: SHA256 })).rejects.toThrow(
      'searchHash: PolySwarm answered without the list of results (the answer was an object)'
    );
    await expect(run('searchUrl', { url: 'https://example.com/' })).rejects.toThrow(
      'searchUrl: PolySwarm answered without the list of results (the answer was an object)'
    );
  });

  it('returns found false on a success answer without results', async () => {
    mockClient.request.mockResolvedValue({ data: { status: 'OK' } });
    await expect(run('searchHash', { hash: SHA256 })).resolves.toEqual({
      found: false,
      artifacts: [],
    });
  });

  it('returns found false on an empty answer and names the type of any other answer', async () => {
    const none = { found: false, artifacts: [] };
    for (const data of [undefined, null, '', {}, []]) {
      mockClient.request.mockResolvedValueOnce({ data });
      await expect(run('searchHash', { hash: SHA256 })).resolves.toEqual(none);
    }
    mockClient.request.mockResolvedValueOnce({ data: '<html>' }).mockResolvedValueOnce({ data: 5 });
    await expect(run('searchUrl', { url: 'https://example.com/' })).rejects.toThrow(
      'searchUrl: PolySwarm answered without the list of results (the answer was a string of 6 characters)'
    );
    await expect(run('searchUrl', { url: 'https://example.com/' })).rejects.toThrow(
      '(the answer was a number)'
    );
  });

  it('returns found false on a 404 and on an empty result', async () => {
    mockClient.request.mockRejectedValueOnce(httpError(404)).mockResolvedValueOnce(ok([]));
    const none = { found: false, artifacts: [] };
    await expect(run('searchHash', { hash: SHA256 })).resolves.toEqual(none);
    await expect(run('searchHash', { hash: SHA256 })).resolves.toEqual(none);
  });

  it('explains the documented AMBIGUOUS_HASH refusal by its code', async () => {
    mockClient.request.mockRejectedValueOnce(
      httpError(400, { status: 'error', errors: { code: 'AMBIGUOUS_HASH' } })
    );
    await expect(run('searchHash', { hash: MD5 })).rejects.toThrow(
      'searchHash: PolySwarm refused the hash (400). A sha1 or md5 that matches several samples is refused as ambiguous: search with the sha256'
    );
  });

  it('throws another 400 unchanged', async () => {
    const other = httpError(400, { status: 'error', errors: 'Invalid hash' });
    mockClient.request.mockRejectedValueOnce(other);
    await expect(run('searchHash', { hash: MD5 })).rejects.toBe(other);
  });

  it('throws a 500 unchanged', async () => {
    const error = httpError(500);
    mockClient.request.mockRejectedValueOnce(error);
    await expect(run('searchHash', { hash: SHA256 })).rejects.toBe(error);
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

  it('returns found false on a success answer without a list of results', async () => {
    mockClient.request.mockResolvedValueOnce({ data: { status: 'OK' } });
    await expect(run('searchUrl', { url: 'https://example.com/' })).resolves.toEqual({
      found: false,
      artifacts: [],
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

  it('returns an empty list as is and fails on an answer without the list', async () => {
    mockClient.request
      .mockResolvedValueOnce(ok([]))
      .mockResolvedValueOnce(ok(null))
      .mockResolvedValueOnce({ data: '<html>' });
    await expect(run('searchIoc', { domain: 'example.com' })).resolves.toEqual({
      results: [],
      hasMore: false,
      offset: null,
    });
    for (let i = 0; i < 2; i++) {
      await expect(run('searchIoc', { domain: 'example.com' })).rejects.toThrow(
        'searchIoc: PolySwarm answered without the list of results'
      );
    }
  });

  it('fails on a 200 answer that carries errors, with the text PolySwarm sent', async () => {
    mockClient.request.mockResolvedValueOnce({
      data: { status: 'error', errors: 'Index unavailable' },
    });
    await expect(run('searchIoc', { domain: 'example.com' })).rejects.toThrow(
      'searchIoc: PolySwarm answered with an error: Index unavailable'
    );
  });

  it.each([
    ['searchIoc', { domain: 'example.com' }],
    ['searchMetadata', { query: 'a:b' }],
  ])('%s treats an empty answer as the empty list', async (name, input) => {
    for (const data of [undefined, null, '', {}, []]) {
      mockClient.request.mockResolvedValueOnce({ data });
      await expect(run(name, input)).resolves.toEqual({
        results: [],
        hasMore: false,
        offset: null,
      });
    }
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
    expect(parse('searchIoc', { domain: 'example.com', limit: 0 }).success).toBe(false);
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

  it('explains the documented AMBIGUOUS_HASH refusal by its code', async () => {
    const ambiguous = httpError(400, {
      status: 'error',
      errors: { code: 'AMBIGUOUS_HASH', hash_type: 'md5', sha256s: [SHA256], truncated: false },
    });
    mockClient.request.mockRejectedValueOnce(ambiguous);
    const thrown = await run('getIocsByHash', { hash: MD5 }).catch((e) => e);
    expect(thrown.message).toBe(
      'getIocsByHash: PolySwarm refused the hash (400). A sha1 or md5 that matches several samples is refused as ambiguous: search with the sha256'
    );
    expect(thrown.cause).toBeUndefined();
  });

  it('throws another 400 unchanged', async () => {
    const other = httpError(400, { status: 'error', errors: 'Invalid input' });
    mockClient.request.mockRejectedValueOnce(other);
    await expect(run('getIocsByHash', { hash: SHA1 })).rejects.toBe(other);
  });
});

describe('downloadArtifact', () => {
  it('returns the file as base64 with its size', async () => {
    mockClient.request.mockResolvedValueOnce({
      data: new TextEncoder().encode('MZ-sample').buffer,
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

  it('takes the Buffer the client hands over in Node, also for a JSON file sent as binary', async () => {
    const json = Buffer.from('{"status":"OK"}');
    mockClient.request
      .mockResolvedValueOnce({ data: Buffer.from('MZ'), headers: {} })
      .mockResolvedValueOnce({
        data: json,
        headers: { 'content-type': 'application/octet-stream' },
      });
    await expect(run('downloadArtifact', { hash: SHA256 })).resolves.toEqual({
      contentBase64: Buffer.from('MZ').toString('base64'),
      size: 2,
    });
    await expect(run('downloadArtifact', { hash: SHA256 })).resolves.toEqual({
      contentBase64: json.toString('base64'),
      size: json.length,
    });
  });

  it('returns a file that is not a PolySwarm JSON message, whatever its content type says', async () => {
    mockClient.request
      .mockResolvedValueOnce({
        data: Buffer.from('not json at all'),
        headers: { 'content-type': 'application/json' },
      })
      .mockResolvedValueOnce({
        data: Buffer.from('{"other":1}'),
        headers: { 'content-type': 'application/json' },
      });
    await expect(run('downloadArtifact', { hash: SHA256 })).resolves.toMatchObject({ size: 15 });
    await expect(run('downloadArtifact', { hash: SHA256 })).resolves.toMatchObject({ size: 11 });
  });

  it('fails when the answer is a JSON message or not binary data, without passing it on', async () => {
    const message = Buffer.from(`{"status":"error","errors":"see ${UPLOAD_URL}"}`);
    mockClient.request
      .mockResolvedValueOnce({ data: message, headers: { 'content-type': 'application/json' } })
      .mockResolvedValueOnce({ data: 'text', headers: {} });
    for (let i = 0; i < 2; i++) {
      const thrown = await run('downloadArtifact', { hash: SHA256 }).catch((e) => e);
      expect(thrown.message).toBe(
        'downloadArtifact: PolySwarm answered with a message instead of the file'
      );
      expect(thrown.cause).toBeUndefined();
    }
  });

  it('names the Kibana response limit and the size when the sample is too large', async () => {
    const tooLarge = (headers: Record<string, string>) =>
      Object.assign(new Error('maxContentLength size of 1048576 exceeded'), {
        isAxiosError: true,
        code: 'ERR_BAD_RESPONSE',
        config: { url: 'https://s3.example/x?X-Amz-Signature=secret' },
        request: { res: { headers } },
      });
    mockClient.request
      .mockRejectedValueOnce(tooLarge({ 'content-length': '2000000' }))
      .mockRejectedValueOnce(tooLarge({}));
    const errors = [
      await run('downloadArtifact', { hash: MD5 }).catch((e) => e),
      await run('downloadArtifact', { hash: MD5 }).catch((e) => e),
    ];
    expect(errors.map((e) => e.message)).toEqual([
      'downloadArtifact: the answer from PolySwarm (2000000 bytes) is larger than the 1048576-byte limit that Kibana sets for responses (xpack.actions.maxResponseContentLength, 1 MB by default); ask a Kibana administrator to raise it',
      'downloadArtifact: the answer from PolySwarm is larger than the 1048576-byte limit that Kibana sets for responses (xpack.actions.maxResponseContentLength, 1 MB by default); ask a Kibana administrator to raise it',
    ]);
    expect(errors.every((e) => !JSON.stringify(e).includes('Signature') && !e.cause)).toBe(true);
  });

  it('names both causes of a 404', async () => {
    mockClient.request.mockRejectedValueOnce(httpError(404));
    await expect(run('downloadArtifact', { hash: SHA256 })).rejects.toThrow(
      'downloadArtifact: PolySwarm has no downloadable sample for this hash (404): it is not in the corpus, or it is withheld because it is known-good'
    );
  });

  it('reports another status without the signed storage link of the error', async () => {
    const signed = (status: number) =>
      Object.assign(httpError(status), {
        message: 'Request failed: https://s3.example/x?X-Amz-Signature=secret',
        config: { url: 'https://s3.example/x?X-Amz-Signature=secret' },
      });
    mockClient.request
      .mockRejectedValueOnce(signed(500))
      .mockRejectedValueOnce(signed(401))
      .mockRejectedValueOnce(signed(403));
    const errors = [
      await run('downloadArtifact', { hash: SHA256 }).catch((e) => e),
      await run('downloadArtifact', { hash: SHA256 }).catch((e) => e),
      await run('downloadArtifact', { hash: SHA256 }).catch((e) => e),
    ];
    expect(errors.map((e) => e.message)).toEqual([
      'downloadArtifact: the download failed (status 500)',
      `downloadArtifact: ${REFUSED}`,
      `downloadArtifact: ${REFUSED}`,
    ]);
    expect(errors.every((e) => !JSON.stringify(e).includes('Signature') && !e.cause)).toBe(true);
  });
});
