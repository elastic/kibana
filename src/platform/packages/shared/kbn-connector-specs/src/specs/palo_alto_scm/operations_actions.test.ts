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
  OPERATIONS,
  httpError,
  mockClient,
  ok,
  parse,
  refusal,
  run,
  sent,
} from './test_helpers';

describe('configuration push and jobs', () => {
  it('pushes the named folders with the folders body key', async () => {
    mockClient.request.mockResolvedValue(ok({ success: true, job_id: '115' }));
    await expect(
      run('pushCandidateConfig', { folders: ['Mobile Users'], admin: ['svc@123.iam'] })
    ).resolves.toEqual({ success: true, job_id: '115' });
    expect(sent()).toMatchObject({
      method: 'POST',
      url: `${OPERATIONS}/config-versions/candidate:push`,
      data: { folders: ['Mobile Users'], admin: ['svc@123.iam'] },
    });
  });

  it('refuses a push without folders or without an administrator', () => {
    const admin = ['svc@123.iam'];
    const folders = ['Mobile Users'];
    expect(refusal('pushCandidateConfig', { folders: [], admin })).toMatch(/Too small/);
    expect(refusal('pushCandidateConfig', { folders, admin: [] })).toMatch(/Too small/);
    expect(parse('pushCandidateConfig', { folders }).error?.issues[0]?.path).toEqual(['admin']);
  });

  it('reads a job by numeric id', async () => {
    const job = { data: [{ id: '115', status_str: 'FIN', result_str: 'OK' }] };
    mockClient.request.mockResolvedValue(ok(job));
    await expect(run('getConfigJob', { jobId: '115' })).resolves.toEqual(job);
    expect(sent()).toMatchObject({ method: 'GET', url: `${OPERATIONS}/jobs/115` });
    expect(refusal('getConfigJob', { jobId: '../versions' })).toMatch(/Invalid string/);
  });

  it('surfaces the 500 the vendor answers for an unknown job id', async () => {
    mockClient.request.mockRejectedValue(
      httpError(500, { _errors: [{ message: 'The list of jobs cannot be loaded right now.' }] })
    );
    await expect(run('getConfigJob', { jobId: '999999999' })).rejects.toThrow(
      'getConfigJob: 500 The list of jobs cannot be loaded right now.'
    );
  });

  it('lists configuration versions one page at a time', async () => {
    mockClient.request.mockResolvedValue(ok({ data: [], total: 0 }));
    await run('listConfigVersions', { limit: 10, offset: 20 });
    expect(sent()).toMatchObject({
      url: `${OPERATIONS}/config-versions`,
      params: { limit: 10, offset: 20 },
    });
    expect(refusal('listConfigVersions', { limit: 1001 })).toMatch(/Too big/);
  });

  it('rolls back by pushing an earlier version', async () => {
    mockClient.request.mockResolvedValue(ok({ success: true, job_id: '116' }));
    await run('rollbackRunningConfig', { version: 3, containers: ['Remote Networks'] });
    expect(sent()).toMatchObject({
      method: 'POST',
      url: `${OPERATIONS}/config-versions:push`,
      data: { version: 3, containers: ['Remote Networks'] },
    });
    expect(refusal('rollbackRunningConfig', { version: 3, devices: ['12345'] })).toMatch(
      /Invalid string/
    );
  });

  it('surfaces a 400 with the vendor message', async () => {
    mockClient.request.mockRejectedValue(
      httpError(400, { _errors: [{ code: 'E003', message: 'Invalid Request Payload' }] })
    );
    await expect(
      run('pushCandidateConfig', { folders: ['All'], admin: ['svc@123.iam'] })
    ).rejects.toThrow('pushCandidateConfig: 400 Invalid Request Payload');
  });
});

describe('folders and users', () => {
  it('lists folders', async () => {
    mockClient.request.mockResolvedValue(ok({ data: [{ name: 'Shared' }], total: 1 }));
    await run('listFolders', { name: 'Shared' });
    expect(sent()).toMatchObject({
      method: 'GET',
      url: `${API}/config/setup/v1/folders`,
      params: { name: 'Shared' },
    });
  });

  it('looks up a user with an exact match by default', async () => {
    mockClient.request.mockResolvedValue(ok({ success: true, result: { domain: 'example.com' } }));
    await run('getUser', {
      domain: 'example.com',
      attrName: 'User Principal Name',
      attrValue: 'alice@example.com',
    });
    expect(sent()).toMatchObject({
      method: 'POST',
      url: `${API}/cie/directory-sync/v1/cache-users`,
      data: {
        domain: 'example.com',
        name: { attrName: 'User Principal Name', attrValue: 'alice@example.com', match: 'equal' },
      },
    });
  });

  it('sends the page of a directory search', async () => {
    mockClient.request.mockResolvedValue(ok({ success: true, result: { domain: 'example.com' } }));
    await run('getUser', {
      domain: 'example.com',
      attrName: 'Name',
      attrValue: 'a',
      match: 'textSearch',
      pageNum: 2,
      pageSz: 500,
    });
    expect(sent().data).toMatchObject({ pageNum: 2, pageSz: 500 });
  });

  it('surfaces the directory error message of an unknown domain', async () => {
    mockClient.request.mockRejectedValue(
      httpError(404, { success: true, result: { error: { 'error-message': 'Domain not found' } } })
    );
    await expect(
      run('getUser', { domain: 'x.example', attrName: 'Name', attrValue: 'a' })
    ).rejects.toThrow('getUser: 404 Domain not found');
  });
});
