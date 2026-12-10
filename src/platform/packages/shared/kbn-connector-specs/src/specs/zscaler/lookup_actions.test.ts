/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Zscaler } from './zscaler';
import { API, httpError, mockClient, run } from './test_helpers';

const MD5 = 'd41d8cd98f00b204e9800998ecf8427e';

describe('lookup and activation actions', () => {
  it('lookupUrlClassification posts the URLs as a bare array', async () => {
    const answer = [{ url: 'example.com', urlClassifications: ['NEWS_AND_MEDIA'] }];
    mockClient.post.mockResolvedValueOnce({ data: answer });
    expect(await run('lookupUrlClassification', { urls: ['example.com'] })).toEqual(answer);
    expect(mockClient.post).toHaveBeenCalledWith(`${API}/urlLookup`, ['example.com']);
  });

  it('lookupUrlClassification takes at most 100 URLs', () => {
    const schema = Zscaler.actions.lookupUrlClassification.input;
    expect(schema.safeParse({ urls: Array(100).fill('a.com') }).success).toBe(true);
    expect(schema.safeParse({ urls: Array(101).fill('a.com') }).success).toBe(false);
  });

  it('getSandboxReport reads the report with the details type', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { Summary: { Status: 'COMPLETED' } } });
    const result = await run('getSandboxReport', { md5Hash: MD5, details: 'full' });
    expect(mockClient.get).toHaveBeenCalledWith(`${API}/sandbox/report/${MD5}`, {
      params: { details: 'full' },
    });
    expect(result).toEqual({ Summary: { Status: 'COMPLETED' } });
  });

  it('getSandboxReport throws when the quota is used up', async () => {
    mockClient.get.mockRejectedValueOnce(httpError(429));
    await expect(run('getSandboxReport', { md5Hash: MD5 })).rejects.toThrow('status code 429');
    expect(mockClient.get.mock.calls[0][1]).toEqual({ params: { details: undefined } });
  });

  it('getSandboxReport accepts only an MD5 hash', () => {
    const schema = Zscaler.actions.getSandboxReport.input;
    expect(schema.safeParse({ md5Hash: MD5.toUpperCase() }).success).toBe(true);
    for (const md5Hash of [MD5.slice(1), `${MD5}0`, '../'.repeat(10) + 'ab', `g${MD5.slice(1)}`]) {
      expect(schema.safeParse({ md5Hash }).success).toBe(false);
    }
    expect(schema.safeParse({ md5Hash: MD5, details: 'FULL' }).success).toBe(false);
  });

  it('getActivationStatus and activateChanges return the status', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { status: 'PENDING' } });
    expect(await run('getActivationStatus', {})).toEqual({ status: 'PENDING' });
    expect(mockClient.get).toHaveBeenCalledWith(`${API}/status`);
    mockClient.post.mockResolvedValueOnce({ data: { status: 'ACTIVE' } });
    expect(await run('activateChanges', {})).toEqual({ status: 'ACTIVE' });
    expect(mockClient.post).toHaveBeenCalledWith(`${API}/status/activate`, {});
  });
});
