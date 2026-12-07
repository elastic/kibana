/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { assertPolicySuccess, catoRequest, DEFAULT_API_URL, serializePerAccount } from './client';
import { ctx, gqlError, httpError, ok, post, resetMocksAroundEachTest } from './test_helpers';

describe('Cato Networks client', () => {
  resetMocksAroundEachTest();

  it('posts the document and variables to the configured endpoint and returns data', async () => {
    post.mockResolvedValueOnce(ok({ entityLookup: { total: 1 } }));
    await expect(catoRequest(ctx, 'listSites', 'query { x }', { a: 1 })).resolves.toEqual({
      entityLookup: { total: 1 },
    });
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith(DEFAULT_API_URL, {
      query: 'query { x }',
      variables: { a: 1 },
    });
  });

  it('throws the first errors[] message with the action name and the Cato code', async () => {
    post.mockResolvedValueOnce(gqlError('The provided API key was not found', 'Code117'));
    await expect(catoRequest(ctx, 'lookupUser', 'query { x }', {})).rejects.toThrow(
      'lookupUser: The provided API key was not found (Code117)'
    );
  });

  it('throws when the answer has no data (for example an HTML page)', async () => {
    post.mockResolvedValueOnce({ status: 200, data: '<html>login</html>' });
    await expect(catoRequest(ctx, 'getStory', 'query { x }', {})).rejects.toThrow(
      'getStory: the Cato API returned no data'
    );
  });

  it('lets an HTTP 429 through with its status and sends the request only once', async () => {
    post.mockRejectedValueOnce(httpError(429));
    await expect(catoRequest(ctx, 'listEvents', 'query { x }', {})).rejects.toMatchObject({
      response: { status: 429, headers: { 'retry-after': '30' } },
    });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it.each([400, 401, 403, 404, 500, 502, 503, 504])(
    'sends the request once and surfaces an HTTP %d without retrying',
    async (status) => {
      post.mockRejectedValueOnce(httpError(status));
      await expect(catoRequest(ctx, 'listSites', 'query { x }', {})).rejects.toMatchObject({
        response: { status },
      });
      expect(post).toHaveBeenCalledTimes(1);
    }
  );

  describe('assertPolicySuccess', () => {
    it('throws FAILURE with the error code and message', () => {
      expect(() =>
        assertPolicySuccess('publishPolicy', {
          status: 'FAILURE',
          errors: [{ errorCode: 'revisionNotFound', errorMessage: 'No pending revision' }],
        })
      ).toThrow('publishPolicy: revisionNotFound: No pending revision');
    });

    it('throws when the payload is missing', () => {
      expect(() => assertPolicySuccess('quarantineUser', undefined)).toThrow(
        'quarantineUser: FAILURE: the policy change failed'
      );
    });
  });

  describe('serializePerAccount', () => {
    it('runs tasks of one account one after the other, also after a failure', async () => {
      const order: string[] = [];
      let release: () => void = () => {};
      const first = serializePerAccount('a', async () => {
        order.push('first start');
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        order.push('first end');
        throw new Error('first failed');
      });
      const second = serializePerAccount('a', async () => {
        order.push('second');
        return 2;
      });
      await new Promise((resolve) => setImmediate(resolve));
      expect(order).toEqual(['first start']);
      release();
      await expect(first).rejects.toThrow('first failed');
      await expect(second).resolves.toBe(2);
      expect(order).toEqual(['first start', 'first end', 'second']);
    });
  });
});
