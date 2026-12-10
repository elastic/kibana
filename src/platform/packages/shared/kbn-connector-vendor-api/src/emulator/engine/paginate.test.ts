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
  toChannels,
  getJson,
  ids,
} from './__fixtures__/paginated_channels';

describe('withPagination', () => {
  it('pages through a cursor-paginated collection until the vendor end signal', async () => {
    const { fetch, calls } = createChannelsEmulator(5);

    const first = await getJson(fetch, '/conversations.list?limit=2');
    const second = await getJson(
      fetch,
      `/conversations.list?limit=2&cursor=${first.body.response_metadata.next_cursor}`
    );
    const last = await getJson(
      fetch,
      `/conversations.list?limit=2&cursor=${second.body.response_metadata.next_cursor}`
    );

    expect([ids(first.body), ids(second.body), ids(last.body)]).toEqual([
      ['C1-1', 'C1-2'],
      ['C1-3', 'C1-4'],
      ['C1-5'],
    ]);
    expect(last.body.response_metadata.next_cursor).toBe('');
    expect(calls.flatMap(({ responseViolations }) => responseViolations)).toEqual([]);
  });

  it('answers 400 for cursors the emulator did not issue', async () => {
    const { fetch } = createChannelsEmulator(5);

    expect((await getJson(fetch, '/conversations.list?cursor=made-up')).status).toBe(400);
  });

  it('selects offset and page-number slices, reporting the total', async () => {
    const { fetch } = createChannelsEmulator(5);

    const offset = await getJson(fetch, '/offset?offset=3&limit=2');
    const page = await getJson(fetch, '/pages?page=2&per_page=2');

    expect({ ids: ids(offset.body), total: offset.body.total }).toEqual({
      ids: ['C1-4', 'C1-5'],
      total: 5,
    });
    expect(ids(page.body)).toEqual(['C1-3', 'C1-4']);
  });

  it('pages bodies that are the collection itself, with an empty itemsPath', async () => {
    const { fetch, calls } = createChannelsEmulator(5);

    const first = await getJson(fetch, '/monitors?page=0&page_size=2');
    const last = await getJson(fetch, '/monitors?page=2&page_size=2');

    expect([first.body, last.body]).toEqual([toChannels('C1-1', 'C1-2'), toChannels('C1-5')]);
    expect(calls.flatMap(({ responseViolations }) => responseViolations)).toEqual([]);
  });

  it.each([
    [0, []],
    [1, ['C1-1']],
  ])('serves collections of %i items', async (size, expected) => {
    const { body } = await getJson(createChannelsEmulator(size).fetch, '/conversations.list');

    expect(ids(body)).toEqual(expected);
    expect(body.response_metadata.next_cursor).toBe('');
  });

  it('rejects page sizes above the vendor maximum before paginating', async () => {
    const { status } = await getJson(
      createChannelsEmulator(5).fetch,
      '/conversations.list?limit=500'
    );

    expect(status).toBe(422);
  });

  it('reads cursors and page sizes from a JSON body', async () => {
    const { fetch, calls } = createChannelsEmulator(3);
    const search = async (body: object) => {
      const response = await fetch('https://api.example.com/search', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return response.json();
    };

    const first = await search({});
    const last = await search({ start_cursor: first.next_cursor, page_size: 2 });

    expect([ids(first), first.has_more, ids(last), last.has_more, last.next_cursor]).toEqual([
      ['C1-1', 'C1-2'],
      true,
      ['C1-3'],
      false,
      null,
    ]);
    expect(calls.flatMap(({ responseViolations }) => responseViolations)).toEqual([]);
  });

  it('reads cursors from a request header and returns the next one in a response header', async () => {
    const { fetch } = createChannelsEmulator(3);

    const first = await fetch('https://api.example.com/events');
    const cursor = first.headers.get('x-next-cursor') ?? '';
    const last = await fetch('https://api.example.com/events', { headers: { 'X-Cursor': cursor } });

    expect(ids(await last.json())).toEqual(['C1-3']);
    expect(last.headers.has('x-next-cursor')).toBe(false);
    const bad = await fetch('https://api.example.com/events', { headers: { 'X-Cursor': 'nope' } });
    expect(bad.status).toBe(400);
  });

  it('follows Link headers until there is no next page', async () => {
    const { fetch } = createChannelsEmulator(5);
    const pages: string[][] = [];
    let url: string | undefined = 'https://api.example.com/issues?per_page=2';
    while (url) {
      const response: Response = await fetch(url);
      pages.push(ids(await response.json()));
      url = /<([^>]+)>; rel="next"/.exec(response.headers.get('link') ?? '')?.[1];
    }

    expect(pages).toEqual([['C1-1', 'C1-2'], ['C1-3', 'C1-4'], ['C1-5']]);
  });

  it('keeps the request parameters in Link URLs', async () => {
    const response = await createChannelsEmulator(5).fetch(
      'https://api.example.com/issues?per_page=2'
    );

    expect(response.headers.get('link')).toBe(
      '<https://api.example.com/issues?per_page=2&page=2>; rel="next"'
    );
  });

  it('follows next-page URLs in the body until the field is missing', async () => {
    const { fetch, calls } = createChannelsEmulator(3);

    const first = await (await fetch('https://api.example.com/users?$top=2')).json();
    const last = await (await fetch(first['@odata.nextLink'])).json();

    expect([ids(first), ids(last)]).toEqual([['C1-1', 'C1-2'], ['C1-3']]);
    expect(last).not.toHaveProperty(['@odata.nextLink']);
    expect(calls.map(({ status }) => status)).toEqual([200, 200]);
  });

  it('follows opaque next-page URLs, selecting the page with its own unvalidated parameter', async () => {
    const { fetch, calls } = createChannelsEmulator(3);

    const first = await (await fetch('https://api.example.com/alerts')).json();
    const last = await (await fetch(first.nextLink)).json();

    expect([ids(first), ids(last)]).toEqual([['C1-1', 'C1-2'], ['C1-3']]);
    expect(new URL(first.nextLink).searchParams.has('contract-emulator-page')).toBe(true);
    expect(last).not.toHaveProperty('nextLink');
    expect(calls.flatMap(({ requestViolations }) => requestViolations)).toEqual([]);
  });
});
