/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import http from 'http';
import type { AddressInfo } from 'net';
import axios from 'axios';
import { executeDeclarativeRequest } from './execute_declarative_request';
import { getResponsePath, parseNextLinkHeader, responseMappingSchema } from './response_mapping';
import type { DeclarativeRequest, DeclarativeResponseMapping } from './types';

interface Reply {
  status?: number;
  headers?: Record<string, string>;
  body: string | Buffer;
}

/** A real server and a real Axios instance, so Axios parses the bodies as it does in production. */
describe('declarative responses', () => {
  let server: http.Server;
  let origin: string;
  let reply: (url: string) => Reply;
  const seen: Array<{ url: string; headers: http.IncomingHttpHeaders }> = [];

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      seen.push({ url: req.url ?? '', headers: req.headers });
      const { status = 200, headers = {}, body } = reply(req.url ?? '');
      res.writeHead(status, headers);
      res.end(body);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    seen.length = 0;
  });

  const run = (
    response: DeclarativeResponseMapping | undefined,
    overrides: Partial<DeclarativeRequest> = {}
  ) =>
    executeDeclarativeRequest({
      // Jest runs in jsdom, where Axios would pick its browser adapter.
      client: axios.create({
        adapter: 'http',
        headers: { Authorization: 'Bearer secret' },
        proxy: false,
      }),
      request: {
        method: 'GET',
        baseUrl: '{{ config.baseUrl }}',
        path: '/items',
        response,
        ...overrides,
      },
      input: {},
      config: { baseUrl: origin },
    });

  /** The HTTP response of a failed run. */
  const failure = (result: Promise<unknown>): Promise<{ status: number; data: unknown }> =>
    result.then(
      () => {
        throw new Error('Expected the request to fail.');
      },
      ({ response: { status, data } }) => ({ status, data })
    );

  const json = (value: unknown, rest: Partial<Reply> = {}): Reply => ({
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(value),
    ...rest,
  });

  describe('type', () => {
    it.each(['application/x-amz-json-1.1', 'application/vnd.api+json'])(
      'reads %s as JSON without a type',
      async (contentType) => {
        reply = () => json({ a: 1 }, { headers: { 'content-type': contentType } });
        await expect(run(undefined)).resolves.toEqual({ a: 1 });
      }
    );

    it('returns text as it is, also when it looks like JSON', async () => {
      reply = () => ({ headers: { 'content-type': 'text/plain' }, body: '{"line":1}\n{"line":2}' });
      await expect(run({ type: 'text', outputKey: 'logs' })).resolves.toEqual({
        logs: '{"line":1}\n{"line":2}',
      });
      reply = () => ({ body: '{"line":1}' });
      await expect(run({ type: 'text' })).resolves.toEqual({ data: '{"line":1}' });
    });

    it('returns binary content as base64 with its content type', async () => {
      const bytes = Buffer.from([0, 255, 137, 80, 78, 71]);
      reply = () => ({ headers: { 'content-type': 'image/png' }, body: bytes });
      const file = {
        content: bytes.toString('base64'),
        encoding: 'base64',
        contentType: 'image/png',
      };
      await expect(run({ type: 'binary' })).resolves.toEqual(file);
      await expect(run({ type: 'binary', outputKey: 'file' })).resolves.toEqual({ file });
    });

    it('falls back to a generic content type', async () => {
      reply = () => ({ body: Buffer.from([1]) });
      await expect(run({ type: 'binary' })).resolves.toMatchObject({
        contentType: 'application/octet-stream',
      });
    });

    it.each(['text', 'binary'] as const)('keeps the vendor error of a %s request', async (type) => {
      reply = () => json({ message: 'no such file' }, { status: 404 });
      await expect(failure(run({ type }))).resolves.toEqual({
        status: 404,
        data: { message: 'no such file' },
      });
      reply = () => ({ status: 500, body: 'broken' });
      await expect(failure(run({ type }))).resolves.toEqual({ status: 500, data: 'broken' });
    });
  });

  describe('errorWhen', () => {
    it('fails when the path has a value (JSON-RPC)', async () => {
      const response = {
        dataPath: 'result',
        errorWhen: { path: 'error', messagePath: 'error.message' },
      };
      reply = () => json({ error: { code: -32602, message: 'Invalid params' } });
      await expect(run(response)).rejects.toThrow('The response reports an error: Invalid params');
      reply = () => json({ error: null, result: { id: 1 } });
      await expect(run(response)).resolves.toEqual({ id: 1 });
    });

    it('fails when the value equals the given one (Slack)', async () => {
      const response = { errorWhen: { path: 'ok', equals: false, messagePath: 'error' } };
      reply = () => json({ ok: false, error: 'channel_not_found' });
      await expect(run(response)).rejects.toThrow('channel_not_found');
      reply = () => json({ ok: true });
      await expect(run(response)).resolves.toEqual({ ok: true });
    });

    it('fails when the value differs or is missing (FortiGate)', async () => {
      const response = { errorWhen: { path: 'status', notEquals: 'success' } };
      reply = () => json({ status: 'error' });
      await expect(run(response)).rejects.toThrow('The response reports an error at "status".');
      reply = () => json({ unexpected: true });
      await expect(run(response)).rejects.toThrow('The response reports an error at "status".');
      reply = () => json({ status: 'success' });
      await expect(run(response)).resolves.toEqual({ status: 'success' });
    });

    it('shortens a long vendor message', async () => {
      reply = () => json({ error: 'x'.repeat(5000) });
      const error = await run({ errorWhen: { path: 'error', messagePath: 'error' } }).catch(
        (caught) => caught
      );
      expect(error.message.length).toBeLessThan(1100);
    });
  });

  describe('paginate', () => {
    const pages: Record<string, unknown> = {
      '/items?top=2': { value: [1, 2], '@odata.nextLink': '/items?page=2' },
      '/items?page=2': { value: [3, 4], '@odata.nextLink': '/items?page=3' },
      '/items?page=3': { value: [5] },
    };
    const odata = (maxPages: number): DeclarativeResponseMapping => ({
      dataPath: 'value',
      outputKey: 'items',
      paginate: { nextLink: '@odata.nextLink', maxPages },
    });

    it('joins the pages, sends the query only once, and keeps the headers', async () => {
      reply = (url) => json(pages[url]);
      await expect(run(odata(10), { query: { top: 2 } })).resolves.toEqual({
        items: [1, 2, 3, 4, 5],
        hasMore: false,
      });
      expect(seen.map(({ url }) => url)).toEqual([
        '/items?top=2',
        '/items?page=2',
        '/items?page=3',
      ]);
      expect(seen.every(({ headers }) => headers.authorization === 'Bearer secret')).toBe(true);
    });

    it('stops at maxPages and says there is more', async () => {
      reply = (url) => json(pages[url]);
      await expect(run(odata(2), { query: { top: 2 } })).resolves.toEqual({
        items: [1, 2, 3, 4],
        hasMore: true,
      });
      expect(seen).toHaveLength(2);
    });

    it('follows a Link header and a list without dataPath', async () => {
      reply = (url) =>
        url === '/items'
          ? json([1], {
              headers: {
                link: `<${origin}/items?p=0>; rel="prev", <${origin}/items?p=2>; rel="next"`,
              },
            })
          : json([2]);
      await expect(run({ paginate: { linkHeader: 'link', maxPages: 5 } })).resolves.toEqual({
        data: [1, 2],
        hasMore: false,
      });
    });

    it.each(['https://evil.example/items', '//evil.example/items', 'file:///etc/passwd'])(
      'never follows %s',
      async (link) => {
        reply = () => json({ value: [1], '@odata.nextLink': link });
        await expect(run(odata(5))).rejects.toThrow('leaves the origin of the request');
        expect(seen).toHaveLength(1);
      }
    );

    it('refuses credentials in the next link', async () => {
      reply = () => json({ value: [1], '@odata.nextLink': origin.replace('://', '://user:pass@') });
      await expect(run(odata(5))).rejects.toThrow('leaves the origin of the request');
    });

    it('stops when a link repeats', async () => {
      reply = () => json({ value: [1], '@odata.nextLink': '/items?page=2' });
      await expect(run(odata(20))).rejects.toThrow('repeats an earlier page');
      expect(seen).toHaveLength(2);
    });

    it('fails as a whole when a later page fails', async () => {
      reply = (url) =>
        url === '/items?page=2' ? json({}, { status: 500 }) : json(pages['/items?top=2']);
      await expect(failure(run(odata(5)))).resolves.toEqual({ status: 500, data: {} });
    });

    it('checks every page for a reported error', async () => {
      reply = (url) => json(url === '/items?page=2' ? { error: 'expired' } : pages['/items?top=2']);
      await expect(
        run({ ...odata(5), errorWhen: { path: 'error', messagePath: 'error' } })
      ).rejects.toThrow('expired');
    });

    it('refuses a page that is not a list, and a link that is not text', async () => {
      reply = () => json({ value: { a: 1 } });
      await expect(run(odata(5))).rejects.toThrow('A paged response must be a list');
      reply = () => json({ value: [], '@odata.nextLink': 4 });
      await expect(run(odata(5))).rejects.toThrow('is not a link to the next page');
    });
  });
});

describe('getResponsePath', () => {
  it('reads nested values, list items and names with a dot', () => {
    expect(getResponsePath({ a: { b: [{ c: 1 }] } }, 'a.b.0.c')).toEqual({ found: true, value: 1 });
    expect(getResponsePath({ meta: { '@odata.nextLink': 'x' } }, 'meta.@odata.nextLink')).toEqual({
      found: true,
      value: 'x',
    });
  });

  it('does not read inherited properties', () => {
    expect(getResponsePath({}, 'constructor.name').found).toBe(false);
  });
});

describe('parseNextLinkHeader', () => {
  it.each([
    ['<https://a.example/?p=2>; rel="next"', 'https://a.example/?p=2'],
    ['<https://a.example/?a=1,2>; rel=next', 'https://a.example/?a=1,2'],
    ['<https://a.example/1>; rel="last", </2>; title="x"; rel="prefetch next"', '/2'],
    ['</items?page=2>; title="Page 2, more items"; rel="next"', '/items?page=2'],
    ['</1>; title="a <b>; rel=next, c"; rel="prev", </2>; REL = next', '/2'],
    ['</1>; title="say \\"hi\\", ok"; rel="next"', '/1'],
    ['</1>; title="; rel=next"', undefined],
    ['</1>; crossorigin; rel=next; type=text/html', '/1'],
    ['<https://a.example/1>; rel="last"', undefined],
    ['', undefined],
    [undefined, undefined],
  ])('reads %s', (header, expected) => {
    expect(parseNextLinkHeader(header)).toBe(expected);
  });
});

it('reads a hostile Link header in linear time', () => {
  const startedAt = Date.now();
  for (const start of ['</a>', '</a>;', '</a>; b', '</a>; b=', '</a>; b="']) {
    for (const part of ['<', '</a>;', '; a', ' ', '</a>; b="', '\\"']) {
      expect(parseNextLinkHeader(`${start}${part.repeat(20_000)}!`)).toBeUndefined();
    }
  }
  expect(Date.now() - startedAt).toBeLessThan(2000);
});

describe('responseMappingSchema', () => {
  it.each([
    [{ type: 'text', dataPath: 'a' }, '"dataPath" needs a JSON response'],
    [{ type: 'binary', errorWhen: { path: 'a' } }, '"errorWhen" needs a JSON response'],
    [{ errorWhen: { path: 'a', equals: 1, notEquals: 2 } }, 'not both'],
    [{ paginate: { maxPages: 5 } }, 'Give either "nextLink" or "linkHeader"'],
    [{ paginate: { nextLink: 'a', linkHeader: 'b', maxPages: 5 } }, 'Give either'],
    [{ outputKey: 'hasMore', paginate: { nextLink: 'a', maxPages: 5 } }, 'is an output of'],
    [
      { linkHeader: { outputKey: 'n' }, paginate: { nextLink: 'a', maxPages: 5 } },
      '"linkHeader" cannot be used with it',
    ],
  ])('refuses %j', (response, message) => {
    const { error } = responseMappingSchema.safeParse(response);
    expect(error?.issues.map((issue) => issue.message).join(' ')).toContain(message);
  });

  it.each([1, 21, 2.5])('refuses maxPages %s', (maxPages) => {
    expect(responseMappingSchema.safeParse({ paginate: { nextLink: 'a', maxPages } }).success).toBe(
      false
    );
  });
});
