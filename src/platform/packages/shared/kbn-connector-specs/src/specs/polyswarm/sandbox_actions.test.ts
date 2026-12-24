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
  MD5,
  mockClient,
  ok,
  parse,
  run,
  sent,
  SHA256,
  UPLOAD_URL,
} from './test_helpers';

const VM = { providerSlug: 'cape', vmSlug: 'win-10' };

const answerSubmission = () =>
  mockClient.request
    .mockResolvedValueOnce(ok({ id: BIG_ID, upload_url: UPLOAD_URL }))
    .mockResolvedValueOnce({ status: 200, data: '' })
    .mockResolvedValueOnce(ok({ id: BIG_ID, status: 'PENDING', upload_url: UPLOAD_URL }));

describe('listSandboxProviders', () => {
  it('returns the providers', async () => {
    const providers = { cape: { slug: 'cape', vms: [{ slug: 'win-10' }] } };
    mockClient.request.mockResolvedValueOnce(ok(providers));
    await expect(run('listSandboxProviders')).resolves.toEqual({ providers });
    expect(sent()).toEqual([{ method: 'GET', url: `${API}/sandbox/provider/list` }]);
  });
});

describe('sandboxFile', () => {
  it('creates the task with the provider, uploads without the API key and starts it', async () => {
    answerSubmission();
    await expect(
      run('sandboxFile', {
        fileName: 'q.zip',
        contentBase64: Buffer.from('zip').toString('base64'),
        archiveType: 'zip',
        archivePassword: 'elastic',
        ...VM,
      })
    ).resolves.toEqual({ sandboxTaskId: BIG_ID, result: { id: BIG_ID, status: 'PENDING' } });
    const [create, upload, start] = sent();
    expect(create).toEqual({
      method: 'POST',
      url: `${API}/sandbox/sandboxtask/instance`,
      data: {
        artifact_name: 'q.zip',
        artifact_type: 'FILE',
        community: 'default',
        provider_slug: 'cape',
        vm_slug: 'win-10',
        preprocessing: { type: 'zip', password: 'elastic' },
      },
    });
    expect(upload).toMatchObject({
      method: 'PUT',
      url: UPLOAD_URL,
      headers: { Authorization: undefined },
    });
    expect(start).toEqual({
      method: 'PUT',
      url: `${API}/sandbox/sandboxtask/instance`,
      params: { id: BIG_ID },
      data: { community: 'default' },
    });
  });

  it('offers zip and pdf only and needs the provider and VM', () => {
    const file = { fileName: 'a', contentBase64: 'YQ==', ...VM };
    expect(parse('sandboxFile', { ...file, archiveType: '7zip' }).success).toBe(false);
    expect(parse('sandboxFile', { ...file, vmSlug: undefined }).success).toBe(false);
    expect(inputError('sandboxFile', { ...file, archivePassword: 'p' })).toBe(
      'archivePassword is accepted only together with archiveType'
    );
  });
});

describe('sandboxUrl', () => {
  it('submits the URL with the browser and the URL as content', async () => {
    answerSubmission();
    await run('sandboxUrl', { url: 'https://example.com/', browser: 'edge', ...VM });
    expect(sent()[0].data).toEqual({
      artifact_name: 'https://example.com/',
      artifact_type: 'URL',
      community: 'default',
      provider_slug: 'cape',
      vm_slug: 'win-10',
      browser: 'edge',
    });
    expect(sent()[1].data).toBe('https://example.com/');
    expect(
      parse('sandboxUrl', { url: 'https://example.com/', browser: 'chrome', ...VM }).success
    ).toBe(false);
  });
});

describe('sandboxArtifact', () => {
  it('starts the task with one request, using the artifact id as given', async () => {
    mockClient.request.mockResolvedValueOnce(ok({ id: '555', status: 'PENDING' }));
    await expect(
      run('sandboxArtifact', { artifactId: BIG_ID, providerSlug: 'triage', networkEnabled: false })
    ).resolves.toEqual({ sandboxTaskId: '555', result: { id: '555', status: 'PENDING' } });
    expect(sent()).toEqual([
      {
        method: 'POST',
        url: `${API}/sandbox/sandboxtask`,
        data: {
          artifact_id: BIG_ID,
          provider_slug: 'triage',
          network_enabled: false,
          community: 'default',
        },
      },
    ]);
  });

  it('starts the task in the community of the connector or of the input', async () => {
    (ctx as { config: Record<string, unknown> }).config = { community: 'private' };
    mockClient.request
      .mockResolvedValueOnce(ok({ id: '555' }))
      .mockResolvedValueOnce(ok({ id: '556' }));
    await run('sandboxArtifact', { artifactId: '11', providerSlug: 'cape' });
    await run('sandboxArtifact', { artifactId: '11', providerSlug: 'cape', community: 'default' });
    expect(sent().map(({ data }) => data.community)).toEqual(['private', 'default']);
  });

  it('accepts digits only as artifact id and no hash', () => {
    expect(inputError('sandboxArtifact', { artifactId: 'abc', ...VM })).toBe(
      'must contain digits only'
    );
    expect(parse('sandboxArtifact', { hash: SHA256, ...VM }).success).toBe(false);
  });

  it('throws a failed request unchanged', async () => {
    const error = httpError(404);
    mockClient.request.mockRejectedValueOnce(error);
    await expect(run('sandboxArtifact', { artifactId: '11', providerSlug: 'cape' })).rejects.toBe(
      error
    );
    expect(mockClient.request).toHaveBeenCalledTimes(1);
  });

  it('fails instead of returning a null sandbox task id', async () => {
    mockClient.request.mockResolvedValueOnce(ok({ status: 'PENDING' }));
    await expect(
      run('sandboxArtifact', { artifactId: '11', providerSlug: 'cape' })
    ).rejects.toThrow('sandboxArtifact: PolySwarm did not return the sandbox task id');
  });
});

describe('sandbox task reads', () => {
  it('reads a task by id and the latest task of a sha256', async () => {
    mockClient.request
      .mockResolvedValueOnce(ok({ id: '555', status: 'SUCCEEDED' }))
      .mockResolvedValueOnce(ok({ id: '556', status: 'FAILED' }));
    await expect(run('sandboxTaskStatus', { sandboxTaskId: '555' })).resolves.toEqual({
      id: '555',
      status: 'SUCCEEDED',
    });
    await expect(
      run('sandboxTaskLatest', { sha256: SHA256, sandbox: 'cape', community: 'private' })
    ).resolves.toEqual({ id: '556', status: 'FAILED' });
    expect(sent()).toEqual([
      {
        method: 'GET',
        url: `${API}/sandbox/sandboxtask`,
        params: { sandbox_task_id: '555', community: 'default' },
      },
      {
        method: 'GET',
        url: `${API}/sandbox/sandboxtask/latest`,
        params: { sha256: SHA256, sandbox: 'cape', community: 'private' },
      },
    ]);
    expect(parse('sandboxTaskLatest', { sha256: MD5, sandbox: 'cape' }).success).toBe(false);
  });

  it('returns a summary of the task without the upload link', async () => {
    const report = {
      signatures: [{ name: 's', description: 'd', data: [{ cid: 1 }] }],
      behavior: { processes: [{ pid: 1 }, { pid: 2 }], summary: { keys: ['a'] } },
    };
    mockClient.request
      .mockResolvedValueOnce(ok({ id: '555', upload_url: UPLOAD_URL, report }))
      .mockResolvedValueOnce(ok({ id: '556', upload_url: UPLOAD_URL, report }));
    const compact = {
      id: '555',
      report: {
        signatures: [{ name: 's', description: 'd' }],
        signaturesTotal: 1,
        behavior: { processCount: 2, processesOmitted: true, summary: { keysTotal: 1 } },
      },
    };
    await expect(run('sandboxTaskStatus', { sandboxTaskId: '555' })).resolves.toEqual(compact);
    await expect(run('sandboxTaskLatest', { sha256: SHA256, sandbox: 'cape' })).resolves.toEqual({
      ...compact,
      id: '556',
    });
  });
});

describe('answers above the Kibana response limit', () => {
  const tooLarge = () =>
    Object.assign(new Error('maxContentLength size of 1048576 exceeded'), {
      isAxiosError: true,
      code: 'ERR_BAD_RESPONSE',
    });
  const message = (action: string) =>
    `${action}: the answer from PolySwarm is larger than the 1048576-byte limit that Kibana sets for responses (xpack.actions.maxResponseContentLength, 1 MB by default); ask a Kibana administrator to raise it`;

  it.each([
    ['sandboxTaskStatus', { sandboxTaskId: BIG_ID }],
    ['sandboxTaskLatest', { sha256: SHA256, sandbox: 'cape' }],
  ])('names the setting to raise for %s', async (action, input) => {
    mockClient.request.mockRejectedValueOnce(tooLarge());
    await expect(run(action, input)).rejects.toThrow(message(action));
  });
});
