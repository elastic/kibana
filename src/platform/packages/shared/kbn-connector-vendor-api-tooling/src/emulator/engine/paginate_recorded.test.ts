/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createEmulatorFetch } from '../fetch/create_emulator_fetch';
import {
  spec,
  pagination,
  toChannels,
  slackPage,
  createRecordedEmulator,
  getJson,
  ids,
} from './__fixtures__/paginated_channels';
import type { RecordedExchange } from './stored_responses';

describe('withPagination', () => {
  describe('with recorded pages', () => {
    const recordedPages = [
      slackPage(undefined, ['CA', 'CB'], 'dXNlcjpVMDYx'),
      slackPage('dXNlcjpVMDYx', ['CC'], ''),
    ];

    it('serves the recorded items and hands out the recorded cursors', async () => {
      const { fetch } = createRecordedEmulator(recordedPages);

      const first = await getJson(fetch, '/conversations.list?limit=2');
      const last = await getJson(fetch, '/conversations.list?limit=2&cursor=dXNlcjpVMDYx');

      expect([ids(first.body), first.body.response_metadata.next_cursor]).toEqual([
        ['CA', 'CB'],
        'dXNlcjpVMDYx',
      ]);
      expect([ids(last.body), last.body.response_metadata.next_cursor]).toEqual([['CC'], '']);
    });

    it('maps recorded cursors to their position whatever the page size', async () => {
      const { fetch } = createRecordedEmulator(recordedPages);

      const { body } = await getJson(fetch, '/conversations.list?limit=1&cursor=dXNlcjpVMDYx');

      expect(ids(body)).toEqual(['CC']);
    });

    it('joins pages recorded out of order or more than once', async () => {
      const { fetch } = createRecordedEmulator([
        recordedPages[1],
        recordedPages[0],
        recordedPages[0],
      ]);

      const { body } = await getJson(fetch, '/conversations.list?limit=10');

      expect(ids(body)).toEqual(['CA', 'CB', 'CC']);
    });

    it('pads the recorded items to the requested collection size', async () => {
      const { fetch } = createRecordedEmulator(recordedPages, 5);

      const { body } = await getJson(fetch, '/conversations.list?limit=10');

      expect(ids(body)).toEqual(['CA', 'CB', 'CC', 'CC-2', 'CC-3']);
    });

    it('reads recorded cursors from next-page URLs', async () => {
      const users = { method: 'GET', path: '/users' };
      const { fetch } = createRecordedEmulator([
        {
          operation: users,
          request: { query: { $top: '1' } },
          response: {
            status: 200,
            body: {
              channels: toChannels('U1'),
              '@odata.nextLink': 'https://api.example.com/users?$top=1&$skiptoken=X1',
            },
          },
        },
        {
          operation: users,
          request: { query: { $top: '1', $skiptoken: 'X1' } },
          response: { status: 200, body: { channels: toChannels('U2') } },
        },
      ]);

      const first = await getJson(fetch, '/users?$top=1');
      const { body } = await getJson(fetch, '/users?$top=1&$skiptoken=X1');

      expect(new URL(first.body['@odata.nextLink']).searchParams.get('$skiptoken')).toBe('X1');
      expect([ids(first.body), ids(body)]).toEqual([['U1'], ['U2']]);
    });

    const userPage = (
      id: string,
      cursor: string | undefined,
      names: string[],
      next: string
    ): RecordedExchange => ({
      operation: { method: 'GET', path: '/users/{id}/items' },
      request: { pathParameters: { id }, query: cursor ? { cursor } : {} },
      response: {
        status: 200,
        body: { channels: toChannels(...names), response_metadata: { next_cursor: next } },
      },
    });

    it('pages only the recordings of the same path parameters', async () => {
      const { fetch } = createRecordedEmulator([
        userPage('1', undefined, ['A1'], 'one-next'),
        userPage('1', 'one-next', ['A2'], ''),
        userPage('2', undefined, ['B1'], 'two-next'),
        userPage('2', 'two-next', ['B2'], ''),
      ]);

      const first = await getJson(fetch, '/users/2/items?limit=1');
      const second = await getJson(fetch, '/users/2/items?limit=1&cursor=two-next');
      const otherUser = await getJson(fetch, '/users/1/items?limit=5');

      expect(ids(first.body)).toEqual(['B1']);
      expect(first.body.response_metadata.next_cursor).toBe('two-next');
      expect(ids(second.body)).toEqual(['B2']);
      expect(ids(otherUser.body)).toEqual(['A1', 'A2']);
    });

    it('gives a request no recording matches the first collection', async () => {
      const { fetch } = createRecordedEmulator([
        userPage('1', undefined, ['A1'], ''),
        userPage('2', undefined, ['B1'], ''),
      ]);

      const { body } = await getJson(fetch, '/users/3/items');

      expect(ids(body)).toEqual(['A1']);
    });

    it('keeps pages together when only later ones send the object holding a nested cursor', async () => {
      const nestedPage = (
        body: Record<string, unknown>,
        names: string[],
        next?: string
      ): RecordedExchange => ({
        operation: { method: 'POST', path: '/nested-search' },
        request: { body },
        response: {
          status: 200,
          body: { channels: toChannels(...names), ...(next ? { next_cursor: next } : {}) },
        },
      });
      const { fetch } = createRecordedEmulator([
        nestedPage({ filter: 'open' }, ['A'], 'second'),
        nestedPage({ filter: 'open', page: { cursor: 'second' } }, ['B']),
        nestedPage({ filter: 'closed' }, ['C']),
      ]);
      const search = async (body: Record<string, unknown>) => {
        const response = await fetch('https://api.example.com/nested-search', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
        return response.json();
      };

      const first = await search({ filter: 'open', page: { limit: 1 } });
      const second = await search({
        filter: 'open',
        page: { limit: 1, cursor: first.next_cursor },
      });
      const other = await search({ filter: 'closed' });

      expect(first.next_cursor).toBe('second');
      expect([ids(first), ids(second), ids(other)]).toEqual([['A'], ['B'], ['C']]);
    });

    it('serves a fixture as written instead of the recordings', async () => {
      const { fetch } = createEmulatorFetch({
        specs: [spec],
        pagination,
        recordings: [{ exchanges: recordedPages }],
        fixtures: [
          {
            operation: { method: 'GET', path: '/conversations.list' },
            response: {
              status: 200,
              body: { channels: toChannels('F', 'G'), response_metadata: { next_cursor: 'mine' } },
            },
          },
        ],
      });

      const { body } = await getJson(fetch, '/conversations.list?limit=1');

      expect(ids(body)).toEqual(['F', 'G']);
      expect(body.response_metadata.next_cursor).toBe('mine');
    });

    it('serves a matching when fixture as written, and pages the requests it does not match', async () => {
      const { fetch } = createEmulatorFetch({
        specs: [spec],
        pagination,
        recordings: [{ exchanges: recordedPages }],
        fixtures: [
          {
            operation: { method: 'GET', path: '/conversations.list' },
            when: { query: { limit: '7' } },
            response: { status: 200, body: { channels: [] } },
          },
        ],
      });

      const matched = await getJson(fetch, '/conversations.list?limit=7');
      const other = await getJson(fetch, '/conversations.list?limit=2');

      expect(ids(matched.body)).toEqual([]);
      expect(ids(other.body)).toEqual(['CA', 'CB']);
    });

    it('serves runtime fixtures as written, and pages again once they are cleared', async () => {
      const emulator = createEmulatorFetch({
        specs: [spec],
        pagination,
        recordings: [{ exchanges: recordedPages }],
      });
      const operation = { method: 'GET', path: '/conversations.list' };

      emulator.runtimeFixtures.set([
        { operation, response: { status: 200, body: { channels: [] } } },
      ]);
      const empty = await getJson(emulator.fetch, '/conversations.list?limit=2');
      emulator.runtimeFixtures.set([
        { operation, response: { status: 200, body: { channels: toChannels('X', 'Y') } } },
      ]);
      const written = await getJson(emulator.fetch, '/conversations.list?limit=1');
      emulator.runtimeFixtures.clear();
      const paged = await getJson(emulator.fetch, '/conversations.list?limit=2');

      expect(ids(empty.body)).toEqual([]);
      expect(ids(written.body)).toEqual(['X', 'Y']);
      expect(ids(paged.body)).toEqual(['CA', 'CB']);
    });
  });
});
