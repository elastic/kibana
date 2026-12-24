/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API, MD5, SHA256, httpError, json, mockClient, parse, run } from './test_helpers';
import { SubmitFileInputSchema } from './types';

const SUBMITTED = { error: [], data: { task_ids: [42], message: 'Task ID 42 has been submitted' } };
const HELLO = Buffer.from('hello').toString('base64');

const formOf = () => mockClient.post.mock.calls[0][1] as FormData;

describe('submitFile', () => {
  it('uploads the decoded bytes as the file part with only the set options, as text', async () => {
    mockClient.post.mockResolvedValueOnce(json(SUBMITTED));
    await expect(
      run('submitFile', {
        content: HELLO,
        fileName: 'sample.exe',
        machine: 'win10',
        timeout: 120,
        priority: 3,
        memory: true,
        enforceTimeout: false,
      })
    ).resolves.toEqual(SUBMITTED);
    expect(mockClient.post.mock.calls[0][0]).toBe(`${API}/tasks/create/file/`);
    const form = formOf();
    expect([...form.keys()]).toEqual([
      'file',
      'machine',
      'timeout',
      'priority',
      'memory',
      'enforce_timeout',
    ]);
    const part = form.get('file') as File;
    expect(part.name).toBe('sample.exe');
    expect(Buffer.from(await part.arrayBuffer()).toString()).toBe('hello');
    expect(form.get('timeout')).toBe('120');
    expect(form.get('memory')).toBe('true');
    expect(form.get('enforce_timeout')).toBe('false');
  });

  it('sends only the file part when no option is set', async () => {
    mockClient.post.mockResolvedValueOnce(json(SUBMITTED));
    await run('submitFile', { content: HELLO, fileName: 'a.txt' });
    expect([...formOf().keys()]).toEqual(['file']);
  });

  it('accepts padded standard base64 only', () => {
    expect(parse('submitFile', { content: 'aGk=', fileName: 'a' }).success).toBe(true);
    expect(parse('submitFile', { content: 'aGk', fileName: 'a' }).success).toBe(false);
    expect(parse('submitFile', { content: 'a-_b', fileName: 'a' }).success).toBe(false);
    expect(parse('submitFile', { content: 'aG k=', fileName: 'a' }).success).toBe(false);
  });

  it('limits content to 40,000,000 base64 characters', () => {
    expect(SubmitFileInputSchema.shape.content.maxLength).toBe(40_000_000);
  });

  it('refuses an unknown input field instead of dropping it', () => {
    expect(parse('submitFile', { content: HELLO, fileName: 'a', route: 'tor' }).success).toBe(
      false
    );
  });

  it('throws the CAPE text of an error answer sent with HTTP 200', async () => {
    mockClient.post.mockResolvedValueOnce(
      json({ error: true, error_value: "Machine 'win7' does not exist. Available: win10" })
    );
    await expect(
      run('submitFile', { content: HELLO, fileName: 'a', machine: 'win7' })
    ).rejects.toThrow("submitFile: Machine 'win7' does not exist. Available: win10");
  });

  it('throws a 429 once, without trying again', async () => {
    mockClient.post.mockRejectedValueOnce(httpError(429));
    await expect(run('submitFile', { content: HELLO, fileName: 'a' })).rejects.toMatchObject({
      response: { status: 429 },
    });
    expect(mockClient.post).toHaveBeenCalledTimes(1);
  });
});

describe('submitUrl', () => {
  it('posts the URL and the set options as JSON with CAPE field names', async () => {
    mockClient.post.mockResolvedValueOnce(json(SUBMITTED));
    await expect(
      run('submitUrl', {
        url: 'https://example.com/a?b=1',
        package: 'chrome',
        options: 'a=1,b=2',
        tags: 'x64',
        platform: 'windows',
        custom: 'case-1',
        enforceTimeout: true,
      })
    ).resolves.toEqual(SUBMITTED);
    expect(mockClient.post).toHaveBeenCalledWith(`${API}/tasks/create/url/`, {
      url: 'https://example.com/a?b=1',
      package: 'chrome',
      options: 'a=1,b=2',
      tags: 'x64',
      platform: 'windows',
      custom: 'case-1',
      enforce_timeout: true,
    });
  });

  it('accepts http and https URLs up to 2048 characters and refuses other schemes', () => {
    const long = `https://example.com/${'a'.repeat(2028)}`;
    expect(long).toHaveLength(2048);
    expect(parse('submitUrl', { url: long }).success).toBe(true);
    expect(parse('submitUrl', { url: `${long}a` }).success).toBe(false);
    expect(parse('submitUrl', { url: 'http://10.1.2.3/' }).success).toBe(true);
    expect(parse('submitUrl', { url: 'file:///etc/hosts' }).success).toBe(false);
    expect(parse('submitUrl', { url: 'ftp://example.com/' }).success).toBe(false);
  });

  it('keeps timeout and priority within 1 to 86400 and 1 to 3', () => {
    expect(parse('submitUrl', { url: 'https://a.com', timeout: 86400, priority: 3 }).success).toBe(
      true
    );
    expect(parse('submitUrl', { url: 'https://a.com', timeout: 86401 }).success).toBe(false);
    expect(parse('submitUrl', { url: 'https://a.com', priority: 4 }).success).toBe(false);
  });

  it('keeps machine to 100 characters and options to 2000 characters', () => {
    const url = 'https://a.com';
    expect(parse('submitUrl', { url, machine: 'm'.repeat(100) }).success).toBe(true);
    expect(parse('submitUrl', { url, machine: 'm'.repeat(101) }).success).toBe(false);
    expect(parse('submitUrl', { url, options: 'o'.repeat(2000) }).success).toBe(true);
    expect(parse('submitUrl', { url, options: 'o'.repeat(2001) }).success).toBe(false);
  });

  it('throws the CAPE text when URL submission is disabled', async () => {
    mockClient.post.mockResolvedValueOnce(
      json({ error: true, error_value: 'URL Create API is Disabled' })
    );
    await expect(run('submitUrl', { url: 'https://a.com' })).rejects.toThrow(
      'submitUrl: URL Create API is Disabled'
    );
  });

  it('a submission answered with HTTP 500 is never sent again', async () => {
    mockClient.post.mockRejectedValueOnce(httpError(500));
    await expect(run('submitUrl', { url: 'https://example.com/a' })).rejects.toMatchObject({
      response: { status: 500 },
    });
    expect(mockClient.post).toHaveBeenCalledTimes(1);
  });
});

describe('repeated submissions', () => {
  it('a repeated submitFile or submitUrl call sends a new request and returns the new task id', async () => {
    const second = {
      error: [],
      data: { task_ids: [43], message: 'Task ID 43 has been submitted' },
    };
    mockClient.post
      .mockResolvedValueOnce(json(SUBMITTED))
      .mockResolvedValueOnce(json(second))
      .mockResolvedValueOnce(json(SUBMITTED))
      .mockResolvedValueOnce(json(second));
    const file = { content: HELLO, fileName: 'a.txt' };
    await expect(run('submitFile', file)).resolves.toEqual(SUBMITTED);
    await expect(run('submitFile', file)).resolves.toEqual(second);
    await expect(run('submitUrl', { url: 'https://a.com' })).resolves.toEqual(SUBMITTED);
    await expect(run('submitUrl', { url: 'https://a.com' })).resolves.toEqual(second);
    expect(mockClient.post).toHaveBeenCalledTimes(4);
  });
});

describe('getTaskStatus', () => {
  it('reads the status of one task with GET', async () => {
    const answer = { error: false, data: 'reported', has_errors: false };
    mockClient.get.mockResolvedValueOnce(json(answer));
    await expect(run('getTaskStatus', { taskId: 42 })).resolves.toEqual(answer);
    expect(mockClient.get).toHaveBeenCalledWith(`${API}/tasks/status/42/`, {});
  });

  it.each([[[]], [false]])('an answer with error set to %j is a success', async (marker) => {
    const answer = { error: marker, data: 'pending', has_errors: false };
    mockClient.get.mockResolvedValueOnce(json(answer));
    await expect(run('getTaskStatus', { taskId: 5 })).resolves.toEqual(answer);
  });

  it('throws "Task does not exist" for an unknown id', async () => {
    mockClient.get.mockResolvedValueOnce(json({ error: true, error_value: 'Task does not exist' }));
    await expect(run('getTaskStatus', { taskId: 999999 })).rejects.toThrow(
      'getTaskStatus: Task does not exist'
    );
  });

  it('takes a whole task id from 1 to 2147483647', () => {
    expect(parse('getTaskStatus', { taskId: 2_147_483_647 }).success).toBe(true);
    expect(parse('getTaskStatus', { taskId: 2_147_483_648 }).success).toBe(false);
    expect(parse('getTaskStatus', { taskId: 0 }).success).toBe(false);
    expect(parse('getTaskStatus', { taskId: 1.5 }).success).toBe(false);
    expect(parse('getTaskStatus', { taskId: '42' }).success).toBe(false);
  });
});

describe('getFileByHash', () => {
  it('searches by md5 and returns the task count before the tasks', async () => {
    const task = { id: 7, status: 'reported', target: 'a.exe', sample: { md5: MD5 } };
    mockClient.get.mockResolvedValueOnce(json({ error: [], data: [task] }));
    const result = await run('getFileByHash', { hashType: 'md5', hash: ` ${MD5} ` });
    expect(result).toEqual({ total: 1, truncated: false, data: [task] });
    expect(Object.keys(result as object)).toEqual(['total', 'truncated', 'data']);
    expect(mockClient.get).toHaveBeenCalledWith(`${API}/tasks/search/md5/${MD5}/`, {});
  });

  it('returns an empty list for an unknown sha256', async () => {
    mockClient.get.mockResolvedValueOnce(json({ error: false, data: [] }));
    await expect(run('getFileByHash', { hashType: 'sha256', hash: SHA256 })).resolves.toEqual({
      total: 0,
      truncated: false,
      data: [],
    });
    expect(mockClient.get).toHaveBeenCalledWith(`${API}/tasks/search/sha256/${SHA256}/`, {});
  });

  it('sends an upper-case hash in lower case, the only case the CAPE search matches', async () => {
    mockClient.get.mockResolvedValueOnce(json({ error: [], data: [] }));
    await run('getFileByHash', { hashType: 'sha256', hash: SHA256.toUpperCase() });
    expect(mockClient.get).toHaveBeenCalledWith(`${API}/tasks/search/sha256/${SHA256}/`, {});
  });

  it('throws on a CAPE answer without a data list', async () => {
    mockClient.get.mockResolvedValueOnce(json({ error: false, data: 'no list' }));
    await expect(run('getFileByHash', { hashType: 'md5', hash: MD5 })).rejects.toThrow(
      'getFileByHash: unexpected CAPE answer, no data list'
    );
  });

  it('returns at most 100 tasks and marks the list truncated', async () => {
    const tasks = Array.from({ length: 101 }, (_, id) => ({ id }));
    mockClient.get.mockResolvedValueOnce(json({ error: [], data: tasks }));
    const result = (await run('getFileByHash', { hashType: 'md5', hash: MD5 })) as {
      total: number;
      truncated: boolean;
      data: unknown[];
    };
    expect(result.total).toBe(101);
    expect(result.truncated).toBe(true);
    expect(result.data).toHaveLength(100);
  });

  it('refuses a hash whose length does not match its type, naming the expected length', () => {
    const wrong = parse('getFileByHash', { hashType: 'md5', hash: SHA256 });
    expect(wrong.success).toBe(false);
    expect(wrong.error?.issues[0].message).toBe(
      'getFileByHash: a md5 hash is 32 hexadecimal characters'
    );
    expect(parse('getFileByHash', { hashType: 'sha256', hash: MD5 }).success).toBe(false);
    expect(parse('getFileByHash', { hashType: 'md5', hash: 'g'.repeat(32) }).success).toBe(false);
    expect(parse('getFileByHash', { hashType: 'sha1', hash: MD5 }).success).toBe(false);
  });

  it('throws the CAPE text when the hash search is disabled', async () => {
    mockClient.get.mockResolvedValueOnce(
      json({ error: true, error_value: 'Task Search by SHA256 is Disabled' })
    );
    await expect(run('getFileByHash', { hashType: 'sha256', hash: SHA256 })).rejects.toThrow(
      'getFileByHash: Task Search by SHA256 is Disabled'
    );
  });
});

describe('deleteTask', () => {
  it('deletes one task id and returns the CAPE confirmation', async () => {
    const answer = { data: 'Task(s) ID(s) 42 has been deleted' };
    mockClient.get.mockResolvedValueOnce(json(answer));
    await expect(run('deleteTask', { taskId: 42 })).resolves.toEqual(answer);
    expect(mockClient.get).toHaveBeenCalledWith(`${API}/tasks/delete/42/`, {});
  });

  it('throws the failed text for an unknown or unreported task', async () => {
    mockClient.get.mockResolvedValueOnce(
      json({ error: true, failed: 'Task(s) ID(s) 99 failed to remove' })
    );
    await expect(run('deleteTask', { taskId: 99 })).rejects.toThrow(
      'deleteTask: Task(s) ID(s) 99 failed to remove'
    );
  });

  it('throws the CAPE text when deletion is disabled', async () => {
    mockClient.get.mockResolvedValueOnce(
      json({ error: true, error_value: 'Task Deletion API is Disabled' })
    );
    await expect(run('deleteTask', { taskId: 1 })).rejects.toThrow(
      'deleteTask: Task Deletion API is Disabled'
    );
  });

  it('a deletion answered with HTTP 500 is never sent again', async () => {
    mockClient.get.mockRejectedValueOnce(httpError(500));
    await expect(run('deleteTask', { taskId: 5 })).rejects.toMatchObject({
      response: { status: 500 },
    });
    expect(mockClient.get).toHaveBeenCalledTimes(1);
  });

  it('takes exactly one whole task id and no other field', () => {
    expect(parse('deleteTask', { taskId: '1,2' }).success).toBe(false);
    expect(parse('deleteTask', { taskId: 1, status: 'reported' }).success).toBe(false);
  });
});
