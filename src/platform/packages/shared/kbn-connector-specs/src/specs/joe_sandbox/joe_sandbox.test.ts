/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { JoeSandbox } from './joe_sandbox';

const API_KEY = 'test-api-key';
const CLOUD = 'https://jbxcloud.joesecurity.org/api';
const FORM_HEADERS = { 'Content-Type': 'application/x-www-form-urlencoded' };

const post = jest.fn();
const ctxWith = (
  config: Record<string, unknown> = { apiUrl: CLOUD },
  secrets: Record<string, unknown> = { authType: 'api_key_header', apikey: API_KEY }
) => ({ client: { post }, log: {}, config, secrets }) as unknown as ActionContext;

const run = (action: string, input: unknown, ctx: ActionContext = ctxWith()) =>
  JoeSandbox.actions[action].handler(ctx, input);

/** The urlencoded body of the only request, as a plain object of its fields. */
const sentForm = () => {
  expect(post).toHaveBeenCalledTimes(1);
  const body = post.mock.calls[0][1];
  expect(body).toBeInstanceOf(URLSearchParams);
  return body as URLSearchParams;
};

describe('JoeSandbox', () => {
  beforeEach(() => {
    post.mockReset();
  });

  it('exposes the designed actions, with the submit and download actions kept from agents', () => {
    const { actions } = JoeSandbox;
    expect(Object.keys(actions).sort()).toEqual([
      'deleteAnalysis',
      'downloadReport',
      'getAccountQuota',
      'getAnalysisInfo',
      'getSubmissionInfo',
      'isOnline',
      'listAnalyses',
      'searchByHash',
      'searchByUrl',
      'submitSample',
      'submitUrl',
    ]);
    expect(
      Object.entries(actions)
        .filter(([, action]) => !action.isTool)
        .map(([name]) => name)
        .sort()
    ).toEqual(['deleteAnalysis', 'downloadReport', 'submitSample', 'submitUrl']);
    expect(JoeSandbox.metadata.supportedFeatureIds).toEqual(['agentBuilder', 'workflows']);
  });

  describe('the actions without a file send one urlencoded POST with the API key in the body', () => {
    it.each([
      [
        'getSubmissionInfo',
        { submissionId: '2001' },
        'submission/info',
        'apikey=test-api-key&submission_id=2001',
      ],
      ['getAnalysisInfo', { webid: '1001' }, 'analysis/info', 'apikey=test-api-key&webid=1001'],
      ['deleteAnalysis', { webid: '1001' }, 'analysis/delete', 'apikey=test-api-key&webid=1001'],
      [
        'searchByHash',
        { hash: 'd41d8cd98f00b204e9800998ecf8427e' },
        'analysis/search',
        'apikey=test-api-key&q=d41d8cd98f00b204e9800998ecf8427e',
      ],
      [
        'searchByUrl',
        { url: 'https://example.com/a?b=1' },
        'analysis/search',
        'apikey=test-api-key&q=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1',
      ],
      ['getAccountQuota', {}, 'account/info', 'apikey=test-api-key'],
      ['isOnline', {}, 'server/online', 'apikey=test-api-key'],
    ])('%s posts to %s', async (action, input, path, wire) => {
      post.mockResolvedValue({ data: { data: { ok: 1 } } });
      await run(action, input);
      expect(post).toHaveBeenCalledWith(`${CLOUD}/v2/${path}`, expect.any(URLSearchParams), {
        headers: FORM_HEADERS,
      });
      expect(sentForm().toString()).toBe(wire);
    });
  });

  it('returns the vendor data of getSubmissionInfo and getAnalysisInfo as is', async () => {
    const data = {
      status: 'finished',
      analyses: [{ webid: '1001', sha256: 'ab', filename: 'a.pdf' }],
    };
    post.mockResolvedValue({ data: { data } });
    await expect(run('getSubmissionInfo', { submissionId: '2001' })).resolves.toEqual(data);
    post.mockResolvedValue({
      data: { data: { status: 'finished', detection: 'clean', score: 0 } },
    });
    await expect(run('getAnalysisInfo', { webid: '1001' })).resolves.toEqual({
      status: 'finished',
      detection: 'clean',
      score: 0,
    });
  });

  it('returns the Joe Sandbox answer of deleteAnalysis, or an empty object when it has no data', async () => {
    post.mockResolvedValue({ data: { data: { deleted: true } } });
    await expect(run('deleteAnalysis', { webid: '1001' })).resolves.toEqual({ deleted: true });
    post.mockResolvedValue({ data: {} });
    await expect(run('deleteAnalysis', { webid: '1001' })).resolves.toEqual({});
    expect(JoeSandbox.actions.deleteAnalysis.scope).toBe('destroy');
  });

  it('wraps search, quota and online results', async () => {
    post.mockResolvedValue({ data: { data: [] } });
    await expect(run('searchByHash', { hash: 'a'.repeat(64) })).resolves.toEqual({
      total: 0,
      analyses: [],
    });
    post.mockResolvedValue({ data: { data: [{ webid: '7' }] } });
    await expect(run('searchByUrl', { url: 'https://example.com' })).resolves.toEqual({
      total: 1,
      analyses: [{ webid: '7' }],
    });
    post.mockResolvedValue({ data: { data: { quota: { daily: { remaining: 3 } } } } });
    await expect(run('getAccountQuota', {})).resolves.toEqual({
      account: { quota: { daily: { remaining: 3 } } },
    });
    post.mockResolvedValue({ data: { data: { online: false } } });
    await expect(run('isOnline', {})).resolves.toEqual({ online: false });
  });

  it('returns the match count and only the first limit matches of a search, without sending limit', async () => {
    post.mockResolvedValue({ data: { data: [{ webid: '1' }, { webid: '2' }, { webid: '3' }] } });
    const result = await run('searchByHash', { hash: 'a'.repeat(32), limit: 2 });
    expect(sentForm().toString()).toBe(`apikey=test-api-key&q=${'a'.repeat(32)}`);
    expect(Object.keys(result as object)).toEqual(['total', 'analyses']);
    expect(result).toEqual({ total: 3, analyses: [{ webid: '1' }, { webid: '2' }] });
    for (const action of ['searchByHash', 'searchByUrl']) {
      const input = action === 'searchByHash' ? { hash: 'a'.repeat(32) } : { url: 'x' };
      const { input: schema } = JoeSandbox.actions[action];
      expect(schema.safeParse({ ...input, limit: 100 }).success).toBe(true);
      expect(schema.safeParse({ ...input, limit: 101 }).success).toBe(false);
      expect(schema.safeParse({ ...input, limit: 0 }).success).toBe(false);
    }
  });

  describe('listAnalyses', () => {
    it('asks for the paginated shape and returns the next token before the items', async () => {
      post.mockResolvedValue({ data: { data: [{ webid: '1' }], pagination: { next: 'tok2' } } });
      const result = await run('listAnalyses', {});
      expect(sentForm().toString()).toBe('apikey=test-api-key&pagination=1');
      expect(Object.keys(result as object)).toEqual(['paginationNext', 'analyses']);
      expect(result).toEqual({ paginationNext: 'tok2', analyses: [{ webid: '1' }] });
    });

    it('sends paginationNext back and drops a null next token on the last page', async () => {
      post.mockResolvedValue({ data: { data: [], pagination: { next: null } } });
      const result = await run('listAnalyses', { paginationNext: 'tok2' });
      expect(sentForm().toString()).toBe('apikey=test-api-key&pagination=1&pagination_next=tok2');
      expect(result).toEqual({ paginationNext: undefined, analyses: [] });
    });
  });

  describe('API URL', () => {
    it('builds the on-premises route from the configured path, with or without a trailing slash', async () => {
      post.mockResolvedValue({ data: { data: { online: true } } });
      for (const apiUrl of [
        'https://sandbox.example.com/joesandbox/index.php/api',
        'https://sandbox.example.com/joesandbox/index.php/api/',
      ]) {
        post.mockClear();
        await run('isOnline', {}, ctxWith({ apiUrl }));
        expect(post.mock.calls[0][0]).toBe(
          'https://sandbox.example.com/joesandbox/index.php/api/v2/server/online'
        );
      }
    });

    it('accepts https only, without credentials, query or fragment, and defaults to Joe Sandbox Cloud', () => {
      const schema = JoeSandbox.schema as NonNullable<typeof JoeSandbox.schema>;
      expect(schema.parse({})).toEqual({ apiUrl: CLOUD });
      expect(schema.safeParse({ apiUrl: 'https://sandbox.example.com/api' }).success).toBe(true);
      const atLimit = `https://sandbox.example.com/${'a'.repeat(2048 - 28)}`;
      expect(atLimit).toHaveLength(2048);
      expect(schema.safeParse({ apiUrl: atLimit }).success).toBe(true);
      expect(schema.safeParse({ apiUrl: `${atLimit}a` }).success).toBe(false);
      expect(JSON.stringify(schema.safeParse({ apiUrl: 'not a url' }).error?.issues)).toContain(
        'Enter an https Joe Sandbox Web API URL'
      );
      for (const apiUrl of [
        'http://jbxcloud.joesecurity.org/api',
        'http://localhost:8080/api',
        'https://user:pass@sandbox.example.com/api',
        'https://sandbox.example.com/api?x=1',
        'https://sandbox.example.com/api#frag',
        'ftp://sandbox.example.com/api',
      ]) {
        expect(schema.safeParse({ apiUrl }).success).toBe(false);
      }
      expect(schema.safeParse({ apiUrl: CLOUD, extra: 1 }).success).toBe(false);
    });
  });

  describe('API key in the form body', () => {
    it('copies the stored key, not another value, into every action body', async () => {
      post.mockResolvedValue({ data: { data: [] }, headers: {} });
      const ctx = ctxWith(undefined, { authType: 'api_key_header', apikey: 'other-key-42' });
      const inputs: Record<string, unknown> = {
        submitSample: { file: 'QUJD' },
        submitUrl: { url: 'https://example.com' },
        getSubmissionInfo: { submissionId: '1' },
        getAnalysisInfo: { webid: '1' },
        listAnalyses: {},
        searchByHash: { hash: 'd41d8cd98f00b204e9800998ecf8427e' },
        searchByUrl: { url: 'x' },
        getAccountQuota: {},
        isOnline: {},
      };
      for (const [action, input] of Object.entries(inputs)) {
        post.mockClear();
        await run(action, input, ctx);
        const body = post.mock.calls[0][1] as URLSearchParams | FormData;
        expect(body.getAll('apikey')).toEqual(['other-key-42']);
      }
      post.mockClear();
      post.mockResolvedValue({
        data: new ArrayBuffer(2),
        headers: { 'content-type': 'text/html' },
      });
      await run('downloadReport', { webid: '1', type: 'html' }, ctx);
      expect((post.mock.calls[0][1] as URLSearchParams).getAll('apikey')).toEqual(['other-key-42']);
    });
  });

  it('throws the platform error with the Joe Sandbox error code and message after one request', async () => {
    const error = Object.assign(new Error('Request failed with status code 403'), {
      response: { status: 403, data: { errors: [{ code: 4, message: 'Invalid API key.' }] } },
    });
    post.mockRejectedValue(error);
    await expect(run('getAnalysisInfo', { webid: '1001' })).rejects.toBe(error);
    expect(error.message).toBe(
      'Request failed with status code 403. Joe Sandbox getAnalysisInfo error code 4: Invalid API key.'
    );
    expect(error.response.status).toBe(403);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('keeps the platform error message when the answer has no Joe Sandbox error', async () => {
    for (const data of [
      undefined,
      null,
      '<html>Not Found</html>',
      { errors: [] },
      { detail: 'x' },
    ]) {
      const error = Object.assign(new Error('Request failed with status code 404'), {
        response: { status: 404, data },
      });
      post.mockRejectedValueOnce(error);
      await expect(run('getAnalysisInfo', { webid: '1' })).rejects.toBe(error);
      expect(error.message).toBe('Request failed with status code 404');
    }
  });

  describe('test handler', () => {
    const { handler } = JoeSandbox.test as NonNullable<typeof JoeSandbox.test>;
    const test = (ctx = ctxWith()) => handler(ctx);

    it('reports connected when the server answers online true or false', async () => {
      post.mockResolvedValue({ data: { data: { online: true } } });
      await expect(test()).resolves.toEqual({ message: 'Connected to Joe Sandbox.' });
      expect(sentForm().toString()).toBe('apikey=test-api-key');
      expect(post.mock.calls[0][0]).toBe(`${CLOUD}/v2/server/online`);
      post.mockResolvedValue({ data: { data: { online: false } } });
      await expect(test()).resolves.toEqual({
        message: 'Connected to Joe Sandbox; the server is in maintenance mode.',
      });
    });

    it('reports connected on any successful status call', async () => {
      post.mockResolvedValue({ data: {} });
      await expect(test()).resolves.toEqual({ message: 'Connected to Joe Sandbox.' });
    });

    it('fails on an invalid key with the Joe Sandbox message', async () => {
      post.mockRejectedValue(
        Object.assign(new Error('Request failed with status code 403'), {
          response: { status: 403, data: { errors: [{ code: 4, message: 'Invalid API key.' }] } },
        })
      );
      await expect(test()).rejects.toThrow(
        'Request failed with status code 403. Joe Sandbox test error code 4: Invalid API key.'
      );
    });
  });
});
