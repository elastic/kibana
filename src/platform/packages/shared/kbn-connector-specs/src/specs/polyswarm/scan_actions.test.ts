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
  BIG_ID,
  ctx,
  httpError,
  inputError,
  mockClient,
  ok,
  parse,
  run,
  sent,
  SHA1,
  SHA256,
  UPLOAD_URL,
} from './test_helpers';

const FILE = { fileName: 'sample.exe', contentBase64: Buffer.from('MZ-file').toString('base64') };

/** Answers the create, upload and start requests of a submission. */
const answerSubmission = (startedResult: Record<string, unknown> = { id: BIG_ID }) =>
  mockClient.request
    .mockResolvedValueOnce(ok({ id: BIG_ID, upload_url: UPLOAD_URL }))
    .mockResolvedValueOnce({ status: 200, data: '' })
    .mockResolvedValueOnce(ok({ ...startedResult, upload_url: UPLOAD_URL }));

describe('scanFile', () => {
  it('creates the instance, uploads the decoded bytes without the API key, then starts it', async () => {
    answerSubmission({ id: BIG_ID, window_closed: false });
    await expect(run('scanFile', FILE)).resolves.toEqual({
      scanId: BIG_ID,
      result: { id: BIG_ID, window_closed: false },
    });
    const [create, upload, start] = sent();
    expect(create).toEqual({
      method: 'POST',
      url: `${API}/instance`,
      data: { artifact_name: 'sample.exe', artifact_type: 'FILE', community: 'default' },
    });
    expect(JSON.stringify(create.data)).toBe(
      '{"artifact_name":"sample.exe","artifact_type":"FILE","community":"default"}'
    );
    expect(upload).toMatchObject({
      method: 'PUT',
      url: UPLOAD_URL,
      headers: { Authorization: undefined },
    });
    expect(Object.keys(upload.headers)).toEqual(['Authorization']);
    expect(Buffer.from(upload.data).toString()).toBe('MZ-file');
    expect(upload.transformRequest[0](upload.data)).toBe(upload.data);
    expect(start).toEqual({
      method: 'PUT',
      url: `${API}/instance`,
      params: { id: BIG_ID },
      data: { community: 'default' },
    });
  });

  it('sends the archive preprocessing and the scan config only when set', async () => {
    (ctx as { config: Record<string, unknown> }).config = { community: 'private' };
    answerSubmission();
    await run('scanFile', {
      ...FILE,
      archiveType: '7zip',
      archivePassword: 'infected',
      scanConfig: 'most-time',
    });
    expect(sent()[0].data).toEqual({
      artifact_name: 'sample.exe',
      artifact_type: 'FILE',
      community: 'private',
      preprocessing: { type: '7zip', password: 'infected' },
      scan_config: 'most-time',
    });
    expect(sent()[2].data).toEqual({ community: 'private' });
  });

  it('refuses archivePassword without archiveType before any request', () => {
    expect(inputError('scanFile', { ...FILE, archivePassword: 'infected' })).toBe(
      'archivePassword is accepted only together with archiveType'
    );
  });

  it('accepts canonical padded base64 only', () => {
    for (const contentBase64 of ['YQ', 'YQ==\n', 'a-_b', 'Y Q==', 'x']) {
      expect(inputError('scanFile', { ...FILE, contentBase64 })).toBe(
        'contentBase64 must be standard padded base64'
      );
    }
    expect(inputError('scanFile', { ...FILE, contentBase64: '' })).toBe('contentBase64 is empty');
    expect(parse('scanFile', { ...FILE, contentBase64: 'YQ==' }).success).toBe(true);
  });

  it('accepts 10485760 base64 characters (7864320 bytes) and refuses more', () => {
    expect(parse('scanFile', { ...FILE, contentBase64: 'A'.repeat(10485760) }).success).toBe(true);
    expect(inputError('scanFile', { ...FILE, contentBase64: 'A'.repeat(10485764) })).toBe(
      'contentBase64 is longer than 10485760 characters (a file of about 7.5 MB), the default workflow step limit'
    );
  });

  it('rejects unknown inputs and missing required ones', () => {
    expect(parse('scanFile', { ...FILE, fileNmae: 'x' }).success).toBe(false);
    expect(parse('scanFile', { contentBase64: FILE.contentBase64 }).success).toBe(false);
    expect(parse('scanFile', { ...FILE, fileName: ' ' }).success).toBe(false);
    expect(parse('scanFile', { ...FILE, archiveType: 'rar' }).success).toBe(false);
  });

  it('reports a failed upload with its status but not the signed link, and does not start', async () => {
    mockClient.request
      .mockResolvedValueOnce(ok({ id: BIG_ID, upload_url: UPLOAD_URL }))
      .mockRejectedValueOnce(
        Object.assign(httpError(403), { message: `Request failed ${UPLOAD_URL}` })
      );
    const error = await run('scanFile', FILE).catch((e) => e);
    expect(error.message).toBe(
      `scanFile: uploading the content failed (status 403); submission ${BIG_ID} was created but not started`
    );
    expect(JSON.stringify(error)).not.toContain('Signature');
    expect(mockClient.request).toHaveBeenCalledTimes(2);
  });

  it('fails when PolySwarm returns no upload link, without uploading', async () => {
    mockClient.request.mockResolvedValueOnce(ok({ id: BIG_ID }));
    await expect(run('scanFile', FILE)).rejects.toThrow(
      'scanFile: PolySwarm did not return the id and upload link of the new submission'
    );
    expect(mockClient.request).toHaveBeenCalledTimes(1);
  });

  it('names a bad key or the plan on a 401 of the start request', async () => {
    mockClient.request
      .mockResolvedValueOnce(ok({ id: BIG_ID, upload_url: UPLOAD_URL }))
      .mockResolvedValueOnce({ status: 200, data: '' })
      .mockRejectedValueOnce(httpError(401));
    await expect(run('scanFile', FILE)).rejects.toThrow(
      'scanFile: PolySwarm refused the request (401/403): the API key is invalid, or your plan does not include this feature'
    );
  });
});

describe('scanUrl', () => {
  it('submits the URL as name and as uploaded content', async () => {
    answerSubmission();
    await expect(
      run('scanUrl', { url: 'https://example.com/x', scanConfig: 'more-time' })
    ).resolves.toEqual({ scanId: BIG_ID, result: { id: BIG_ID } });
    expect(sent()[0].data).toEqual({
      artifact_name: 'https://example.com/x',
      artifact_type: 'URL',
      community: 'default',
      scan_config: 'more-time',
    });
    expect(sent()[1].data).toBe('https://example.com/x');
  });

  it('rejects a value that is not a URL', () => {
    expect(parse('scanUrl', { url: 'hxxp://example[.]com' }).success).toBe(false);
  });
});

describe('getScanResult', () => {
  it('reads the scan in the community path and returns it without an upload link', async () => {
    mockClient.request.mockResolvedValueOnce(
      ok({ id: BIG_ID, window_closed: true, failed: false, polyscore: 0.9, upload_url: null })
    );
    await expect(run('getScanResult', { scanId: BIG_ID, community: 'private' })).resolves.toEqual({
      id: BIG_ID,
      window_closed: true,
      failed: false,
      polyscore: 0.9,
      scanState: 'finished',
    });
    expect(sent()).toEqual([
      { method: 'GET', url: `${API}/consumer/submission/private/${BIG_ID}` },
    ]);
  });

  it.each([
    ['running', { window_closed: false, failed: false }],
    ['finished', { window_closed: true, failed: false }],
    ['failed', { window_closed: false, failed: true }],
    ['failed', { window_closed: true, failed: true }],
    ['running', {}],
  ])('derives scanState %s from %j and keeps the vendor flags', async (scanState, flags) => {
    mockClient.request.mockResolvedValueOnce(ok({ id: BIG_ID, ...flags }));
    await expect(run('getScanResult', { scanId: BIG_ID })).resolves.toEqual({
      id: BIG_ID,
      ...flags,
      scanState,
    });
  });

  it('accepts digits only', () => {
    for (const scanId of ['12a', '..', '%2e', '1/2', '']) {
      expect(parse('getScanResult', { scanId }).success).toBe(false);
    }
  });
});

describe('rescanHash', () => {
  it('posts to the default rescan path with the community and scan-config in the query', async () => {
    mockClient.request.mockResolvedValueOnce(ok({ id: BIG_ID }));
    await expect(run('rescanHash', { hash: SHA1, scanConfig: 'default' })).resolves.toEqual({
      scanId: BIG_ID,
      result: { id: BIG_ID },
    });
    expect(sent()).toEqual([
      {
        method: 'POST',
        url: `${API}/consumer/submission/default/rescan/sha1/${SHA1}`,
        params: { community: 'default', 'scan-config': 'default' },
      },
    ]);
  });

  it('fails instead of returning a null scanId when PolySwarm answers without a digit id', async () => {
    mockClient.request.mockResolvedValueOnce(ok({ id: 'abc' })).mockResolvedValueOnce(ok(null));
    for (let i = 0; i < 2; i++) {
      await expect(run('rescanHash', { hash: SHA256 })).rejects.toThrow(
        'rescanHash: PolySwarm did not return the scan id'
      );
    }
  });
});

describe('rescanById', () => {
  it('posts to the community rescan path of the scan id', async () => {
    mockClient.request.mockResolvedValueOnce(ok({ id: '77' }));
    await expect(run('rescanById', { scanId: BIG_ID })).resolves.toMatchObject({ scanId: '77' });
    expect(sent()).toEqual([
      {
        method: 'POST',
        url: `${API}/consumer/submission/default/rescan/${BIG_ID}`,
        params: {},
      },
    ]);
  });

  it('sends scan-config only when set', async () => {
    mockClient.request.mockResolvedValue(ok({ id: '77' }));
    await run('rescanById', { scanId: '1', scanConfig: 'most-time' });
    await run('rescanById', { scanId: '1' });
    // axios leaves an undefined query value out of the request URL
    expect(sent().map(({ params }) => params['scan-config'])).toEqual(['most-time', undefined]);
    expect(sent()[0].params).not.toHaveProperty('scan_config');
  });

  it('throws a 404 unchanged and fails on an answer without the scan id', async () => {
    const error = httpError(404);
    mockClient.request.mockRejectedValueOnce(error).mockResolvedValueOnce(ok({}));
    await expect(run('rescanById', { scanId: '1' })).rejects.toBe(error);
    await expect(run('rescanById', { scanId: '1' })).rejects.toThrow(
      'rescanById: PolySwarm did not return the scan id'
    );
  });
});

describe('repeat submissions', () => {
  it('scanUrl called twice starts two scans with their own ids', async () => {
    mockClient.request
      .mockResolvedValueOnce(ok({ id: '1', upload_url: UPLOAD_URL }))
      .mockResolvedValueOnce({ status: 200, data: '' })
      .mockResolvedValueOnce(ok({ id: '1' }))
      .mockResolvedValueOnce(ok({ id: '2', upload_url: UPLOAD_URL }))
      .mockResolvedValueOnce({ status: 200, data: '' })
      .mockResolvedValueOnce(ok({ id: '2' }));
    const first = await run('scanUrl', { url: 'https://example.com/' });
    const second = await run('scanUrl', { url: 'https://example.com/' });
    expect([first, second]).toMatchObject([{ scanId: '1' }, { scanId: '2' }]);
  });
});
