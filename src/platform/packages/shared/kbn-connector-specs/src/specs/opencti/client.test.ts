/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  buildFilterGroup,
  editInputs,
  getGraphqlUrl,
  openctiRequest,
  OpenctiGraphqlError,
  toPage,
} from './client';
import {
  ctx,
  ctxFor,
  GRAPHQL_URL,
  gqlError,
  httpError,
  ok,
  post,
  resetMocksAroundEachTest,
} from './test_helpers';

describe('OpenCTI client', () => {
  resetMocksAroundEachTest();

  describe('getGraphqlUrl', () => {
    it.each([
      ['https://opencti.example.com', 'https://opencti.example.com/graphql'],
      ['https://opencti.example.com/', 'https://opencti.example.com/graphql'],
      ['https://opencti.example.com:8443', 'https://opencti.example.com:8443/graphql'],
      ['https://example.com/opencti', 'https://example.com/opencti/graphql'],
      ['https://example.com/opencti/', 'https://example.com/opencti/graphql'],
    ])('appends graphql to %s', (url, expected) => {
      expect(getGraphqlUrl(ctxFor(url))).toBe(expected);
    });
  });

  describe('openctiRequest', () => {
    it('posts the document and variables to the GraphQL endpoint once and returns data', async () => {
      post.mockResolvedValueOnce(ok({ about: { version: '7.261210.0' } }));
      await expect(
        openctiRequest(ctx, 'test', 'query { about { version } }', { a: 1 })
      ).resolves.toEqual({ about: { version: '7.261210.0' } });
      expect(post).toHaveBeenCalledTimes(1);
      expect(post).toHaveBeenCalledWith(GRAPHQL_URL, {
        query: 'query { about { version } }',
        variables: { a: 1 },
      });
    });

    it('throws a GraphQL error answered with HTTP 200 with the action, the code and the message', async () => {
      post.mockResolvedValueOnce(gqlError('You must be logged in to do this.', 'AUTH_REQUIRED'));
      const error = await openctiRequest(ctx, 'getIndicators', 'query { x }', {}).catch(
        (caught: unknown) => caught
      );
      expect(error).toBeInstanceOf(OpenctiGraphqlError);
      expect(error).toMatchObject({
        message: 'getIndicators failed (AUTH_REQUIRED): You must be logged in to do this.',
        code: 'AUTH_REQUIRED',
        vendorMessage: 'You must be logged in to do this.',
      });
    });

    it('throws a GraphQL error without a code with the action and the message', async () => {
      post.mockResolvedValueOnce(gqlError('Something broke'));
      await expect(openctiRequest(ctx, 'listLabels', 'query { x }', {})).rejects.toThrow(
        'listLabels failed: Something broke'
      );
    });

    it.each([
      ['an HTML page', '<!DOCTYPE html><html><body>Sign in</body></html>'],
      ['an empty body', ''],
      ['a JSON object without data or errors', { status: 'ok' }],
      ['a JSON array', []],
    ])(
      'fails a 2xx answer with %s, as from a wrong base path or a sign-in proxy',
      async (_title, data) => {
        post.mockResolvedValueOnce({ status: 200, data });
        await expect(openctiRequest(ctx, 'listLabels', 'query { x }', {})).rejects.toThrow(
          'listLabels failed: OpenCTI did not answer like a GraphQL API; check the URL and its base path'
        );
      }
    );

    it.each([400, 401, 403, 404, 429, 500, 502, 503])(
      'rethrows the axios error of an HTTP %d with its response, the action and the status in its message, without retrying',
      async (status) => {
        const failure = httpError(status);
        post.mockRejectedValueOnce(failure);
        const error = await openctiRequest(ctx, 'createIndicator', 'mutation { x }', {}).catch(
          (caught: unknown) => caught
        );
        expect(error).toBe(failure);
        expect(error).toMatchObject({
          message: `createIndicator failed (HTTP ${status})`,
          response: { status, headers: { 'retry-after': '30' } },
        });
        expect(post).toHaveBeenCalledTimes(1);
      }
    );

    it("adds OpenCTI's message of an HTTP error body to the message", async () => {
      const failure = httpError(400);
      failure.response.data = { errors: [{ message: 'Variable "$first" got invalid value' }] };
      post.mockRejectedValueOnce(failure);
      await expect(openctiRequest(ctx, 'listLabels', 'query { x }', {})).rejects.toThrow(
        'listLabels failed (HTTP 400): Variable "$first" got invalid value'
      );
    });

    it('rethrows a transport error unchanged', async () => {
      const failure = new Error('socket hang up');
      post.mockRejectedValueOnce(failure);
      await expect(openctiRequest(ctx, 'test', 'query { x }', {})).rejects.toBe(failure);
      expect(failure.message).toBe('socket hang up');
    });
  });

  describe('buildFilterGroup', () => {
    it('sends no filter group when no filter is set', () => {
      expect(
        buildFilterGroup([
          ['name', undefined],
          ['ids', undefined],
        ])
      ).toBeUndefined();
    });

    it('combines the set filters with and, each matching any of its keys and values', () => {
      expect(
        buildFilterGroup([
          ['name', 'a'],
          ['x_opencti_score', 70, 'gte'],
          ['revoked', false],
          ['objectLabel', ['x', 'y']],
          [['hashes.MD5', 'hashes.SHA-1'], 'abc'],
          ['ids', undefined],
        ])
      ).toEqual({
        mode: 'and',
        filterGroups: [],
        filters: [
          { key: ['name'], values: ['a'], operator: 'eq', mode: 'or' },
          { key: ['x_opencti_score'], values: [70], operator: 'gte', mode: 'or' },
          { key: ['revoked'], values: [false], operator: 'eq', mode: 'or' },
          { key: ['objectLabel'], values: ['x', 'y'], operator: 'eq', mode: 'or' },
          { key: ['hashes.MD5', 'hashes.SHA-1'], values: ['abc'], operator: 'eq', mode: 'or' },
        ],
      });
    });
  });

  describe('toPage', () => {
    it('returns the nodes, the end cursor while there is a next page, and the total', () => {
      expect(
        toPage({
          pageInfo: { hasNextPage: true, endCursor: 'c2', globalCount: 31 },
          edges: [{ node: { id: '1' } }],
        })
      ).toEqual({ items: [{ id: '1' }], nextCursor: 'c2', total: 31 });
    });

    it('returns a null cursor on the last page', () => {
      expect(
        toPage({ pageInfo: { hasNextPage: false, endCursor: 'c3', globalCount: 0 }, edges: [] })
      ).toEqual({ items: [], nextCursor: null, total: 0 });
    });
  });

  describe('editInputs', () => {
    it('sends one replace per field that is set, keeping numbers and booleans', () => {
      expect(editInputs({ x_opencti_score: 40, revoked: false, description: undefined })).toEqual([
        { key: 'x_opencti_score', value: [40] },
        { key: 'revoked', value: [false] },
      ]);
    });
  });
});
