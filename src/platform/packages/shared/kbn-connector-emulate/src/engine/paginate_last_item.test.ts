/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  createChannelsEmulator,
  createRecordedEmulator,
  getJson,
  ids,
} from './__fixtures__/paginated_channels';
import type { RecordedExchange } from './stored_responses';

describe('withPagination', () => {
  describe('with the cursor in the last item', () => {
    const hit = (id: string, time: number) => ({ id, sort: [time, id] });
    const hitsPage = (
      cursor: string | undefined,
      hits: Array<ReturnType<typeof hit>>
    ): RecordedExchange => ({
      operation: { method: 'GET', path: '/hits' },
      request: { query: cursor ? { search_after: cursor, size: '2' } : { size: '2' } },
      response: { status: 200, body: { channels: hits } },
    });

    it('pages by the value the last item holds, until a page is empty', async () => {
      const { fetch, calls } = createChannelsEmulator(3);
      const lastSort = ({ channels }: { channels: Array<{ sort: string[] }> }) =>
        channels[channels.length - 1].sort.join(',');

      const first = await getJson(fetch, '/hits?size=2');
      const second = await getJson(fetch, `/hits?size=2&search_after=${lastSort(first.body)}`);
      const past = await getJson(fetch, `/hits?size=2&search_after=${lastSort(second.body)}`);

      expect([ids(first.body), ids(second.body), ids(past.body)]).toEqual([
        ['C1-1', 'C1-2'],
        ['C1-3'],
        [],
      ]);
      expect(calls.flatMap(({ responseViolations }) => responseViolations)).toEqual([]);
    });

    it('replays a recorded array cursor as recorded, and reads it joined with commas', async () => {
      const { fetch } = createRecordedEmulator([
        hitsPage(undefined, [hit('a', 3), hit('b', 2)]),
        hitsPage('2,b', [hit('c', 1)]),
      ]);

      const first = await getJson(fetch, '/hits?size=2');
      const second = await getJson(fetch, '/hits?size=2&search_after=2,b');

      expect(first.body.channels).toEqual([hit('a', 3), hit('b', 2)]);
      expect(second.body.channels).toEqual([hit('c', 1)]);
    });

    it.each(['/hits?search_after=2000000001', '/conversations.list?cursor=2000000001'])(
      'answers 400 for a number where the cursor is a string: %s',
      async (path) => {
        expect((await getJson(createChannelsEmulator(3).fetch, path)).status).toBe(400);
      }
    );

    it('hands out the cursor of the page it serves, whatever the page size', async () => {
      const { fetch } = createRecordedEmulator([hitsPage(undefined, [hit('a', 3), hit('b', 2)])]);

      const first = await getJson(fetch, '/hits?size=1');
      const cursor = first.body.channels[0].sort.join(',');
      const second = await getJson(fetch, `/hits?size=1&search_after=${cursor}`);

      expect([ids(first.body), ids(second.body)]).toEqual([['a'], ['b']]);
    });

    it('keeps a string cursor a string', async () => {
      const { fetch } = createChannelsEmulator(3);

      const first = await getJson(fetch, '/charges?limit=2');
      const cursor = first.body.channels[1].id;
      const second = await getJson(fetch, `/charges?limit=2&starting_after_cursor=${cursor}`);

      expect(cursor).not.toBe('C1-2');
      expect(typeof cursor).toBe('string');
      expect(second.body.channels).toHaveLength(1);
    });

    it('writes a numeric cursor over a number, so the item still matches its schema', async () => {
      const { fetch, calls } = createChannelsEmulator(3);

      const first = await getJson(fetch, '/since?limit=2');
      const cursor = first.body.channels[1].id;
      const second = await getJson(fetch, `/since?limit=2&since=${cursor}`);

      expect(typeof cursor).toBe('number');
      expect(second.body.channels).toHaveLength(1);
      expect(calls.flatMap(({ responseViolations }) => responseViolations)).toEqual([]);
    });

    it('maps recorded numeric cursors to their position', async () => {
      const since = { method: 'GET', path: '/since' };
      const { fetch } = createRecordedEmulator([
        {
          operation: since,
          request: { query: { limit: '2' } },
          response: { status: 200, body: { channels: [{ id: 5 }, { id: 4 }] } },
        },
        {
          operation: since,
          request: { query: { limit: '2', since: '4' } },
          response: { status: 200, body: { channels: [{ id: 3 }] } },
        },
      ]);

      const first = await getJson(fetch, '/since?limit=2');
      const second = await getJson(fetch, '/since?limit=2&since=4');

      expect([first.body.channels, second.body.channels]).toEqual([
        [{ id: 5 }, { id: 4 }],
        [{ id: 3 }],
      ]);
    });

    it.each([
      ['the first item omits the field', [{ name: 'a' }, { id: 4 }, { id: 3 }], 'number'],
      ['only the first item holds a number', [{ id: 5 }, { name: 'b' }, { id: 3 }], 'string'],
    ])('follows the cursor it issued when %s', async (_, channels, type) => {
      const { fetch } = createRecordedEmulator([
        {
          operation: { method: 'GET', path: '/sparse' },
          request: { query: { limit: '3' } },
          response: { status: 200, body: { channels } },
        },
      ]);

      // A smaller page than recorded, so its cursor is the emulator's own.
      const first = await getJson(fetch, '/sparse?limit=2');
      const cursor = first.body.channels[1].id;
      const second = await getJson(fetch, `/sparse?limit=2&since=${cursor}`);

      expect(typeof cursor).toBe(type);
      expect(second).toEqual({ status: 200, body: { channels: [{ id: expect.anything() }] } });
    });

    it('answers 400 for a string cursor where it issues a number', async () => {
      const { fetch } = createRecordedEmulator([
        {
          operation: { method: 'GET', path: '/sparse' },
          request: { query: { limit: '3' } },
          response: { status: 200, body: { channels: [{ id: 5 }, { id: 4 }, { id: 3 }] } },
        },
      ]);
      const cursor = Buffer.from('contract-emulator:2').toString('base64url');

      expect((await getJson(fetch, `/sparse?limit=2&since=${cursor}`)).status).toBe(400);
    });

    it('reads a numeric cursor from a JSON body', async () => {
      const { fetch } = createChannelsEmulator(3);
      const search = async (body: object) => {
        const response = await fetch('https://api.example.com/since-search', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
        return response.json();
      };

      const first = await search({});
      const second = await search({ since: first.channels[1].id });

      expect(second.channels).toHaveLength(1);
    });

    it('pages a body that is the collection itself', async () => {
      const { fetch } = createChannelsEmulator(3);

      const first = await getJson(fetch, '/bare-hits');
      const second = await getJson(fetch, `/bare-hits?starting_after_cursor=${first.body[1].id}`);

      expect(second.body).toHaveLength(1);
    });

    it('pages past the recorded items it is padded to', async () => {
      const { fetch } = createRecordedEmulator(
        [hitsPage(undefined, [hit('a', 3), hit('b', 2)])],
        3
      );

      const first = await getJson(fetch, '/hits?size=2');
      const second = await getJson(
        fetch,
        `/hits?size=2&search_after=${first.body.channels[1].sort}`
      );

      expect(ids(second.body)).toHaveLength(1);
    });

    it('reports whether more pages follow', async () => {
      const { fetch } = createChannelsEmulator(3);

      const first = await getJson(fetch, '/flagged-hits');
      const cursor = first.body.channels[1].id;
      const second = await getJson(fetch, `/flagged-hits?starting_after_cursor=${cursor}`);

      expect([first.body.has_more, second.body.has_more]).toEqual([true, false]);
    });

    it('answers 400 for cursors the emulator did not issue', async () => {
      expect(
        (await getJson(createChannelsEmulator(3).fetch, '/hits?search_after=made-up')).status
      ).toBe(400);
    });
  });
});
