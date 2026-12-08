/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import {
  createElasticDocsClient,
  MAX_PAGE_CHARS,
  parseMarkdownPage,
  toMarkdownPageUrl,
} from './client';

const DOCS = 'https://www.elastic.co/docs';

describe('toMarkdownPageUrl', () => {
  it.each([
    ['a full URL', 'https://www.elastic.co/docs/solutions/search'],
    ['a path', '/docs/solutions/search'],
    ['a trailing slash', '/docs/solutions/search/'],
    ['an anchor', '/docs/solutions/search#get-started'],
    ['a query string', '/docs/solutions/search?x=1'],
    ['an existing .md', '/docs/solutions/search.md'],
    ['surrounding whitespace', '  /docs/solutions/search  '],
  ])('reads the Markdown version of %s', (_name, input) => {
    expect(toMarkdownPageUrl(input, DOCS)).toBe('https://www.elastic.co/docs/solutions/search.md');
  });

  it.each([
    ['another host', 'https://evil.example/docs/solutions/search'],
    ['a protocol-relative URL to another host', '//evil.example/docs/solutions/search'],
    ['a host that only starts like the docs host', 'https://www.elastic.co.evil.example/docs/x'],
    ['a path outside the docs', '/blog/some-post'],
    ['a path that climbs out of the docs', '/docs/../blog/some-post'],
    ['a prefix of the docs path', '/docsx/solutions'],
    ['nothing', ''],
  ])('rejects %s', (_name, input) => {
    expect(toMarkdownPageUrl(input, DOCS)).toBeUndefined();
  });

  it('follows a configured docs URL', () => {
    expect(toMarkdownPageUrl('/mirror/docs/a', 'https://mirror.internal/mirror/docs')).toBe(
      'https://mirror.internal/mirror/docs/a.md'
    );
    expect(toMarkdownPageUrl('https://www.elastic.co/docs/a', 'https://mirror.internal/docs')).toBe(
      undefined
    );
  });
});

describe('parseMarkdownPage', () => {
  const page = [
    '﻿---',
    'title: Search with Elasticsearch',
    'description: "Learn what you can build."',
    'url: https://www.elastic.co/docs/solutions/search',
    'products:',
    '  - Elastic Cloud Serverless',
    '  - Elasticsearch',
    'applies_to:',
    '  - Elastic Stack: Generally available',
    '---',
    '',
    '# Search with Elasticsearch',
    'Body text.',
  ].join('\n');

  it('reads the front matter and returns the body', () => {
    expect(parseMarkdownPage(page, `${DOCS}/solutions/search.md`)).toEqual({
      url: 'https://www.elastic.co/docs/solutions/search',
      title: 'Search with Elasticsearch',
      description: 'Learn what you can build.',
      products: ['Elastic Cloud Serverless', 'Elasticsearch'],
      content: '# Search with Elasticsearch\nBody text.',
      truncated: false,
    });
  });

  it('returns a page without front matter whole', () => {
    expect(parseMarkdownPage('# Just a body', `${DOCS}/a.md`)).toEqual({
      url: `${DOCS}/a`,
      title: undefined,
      description: undefined,
      products: [],
      content: '# Just a body',
      truncated: false,
    });
  });

  it('cuts a long page and says so', () => {
    const result = parseMarkdownPage(`---\ntitle: T\n---\n${'x'.repeat(MAX_PAGE_CHARS + 10)}`, 'u');
    expect(result.truncated).toBe(true);
    expect(result.content).toHaveLength(MAX_PAGE_CHARS);
  });
});

describe('createElasticDocsClient', () => {
  const logger = loggingSystemMock.createLogger();
  const create = (fetchFn: jest.Mock, enabled = true) =>
    createElasticDocsClient({
      config: { enabled, url: DOCS },
      logger,
      kibanaVersion: '9.5.0',
      fetchFn: fetchFn as unknown as typeof fetch,
    });
  const json = (body: unknown, status = 200) =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));

  const searchBody = {
    totalResults: 1,
    results: [
      {
        type: 'doc',
        url: '/docs/deploy-manage/security',
        title: '<mark>Security</mark> overview',
        description: 'ignored when a summary exists',
        aiRagOptimizedSummary: 'A <mark>summary</mark>.',
        parents: [{ title: 'Deploy and manage', url: '/docs/deploy-manage' }],
        product: { id: 'elasticsearch', displayName: 'Elasticsearch' },
        lastUpdated: '2026-11-27T11:27:57Z',
      },
    ],
  };

  it('searches by relevance with the product filter and strips highlight tags', async () => {
    const fetchFn = jest.fn().mockReturnValue(json(searchBody));
    const result = await create(fetchFn).search({ query: 'security', product: 'kibana', size: 3 });

    const [url, init] = fetchFn.mock.calls[0];
    expect(new URL(url).pathname).toBe('/docs/_api/v1/search');
    expect(Object.fromEntries(new URL(url).searchParams)).toEqual({
      q: 'security',
      product: 'kibana',
      size: '3',
      sort: 'relevance',
    });
    expect(init.headers['User-Agent']).toBe('Kibana/9.5.0');
    expect(result).toEqual({
      kind: 'ok',
      value: {
        totalResults: 1,
        hits: [
          {
            url: 'https://www.elastic.co/docs/deploy-manage/security',
            title: 'Security overview',
            summary: 'A summary.',
            breadcrumbs: ['Deploy and manage'],
            product: 'Elasticsearch',
            lastUpdated: '2026-11-27T11:27:57Z',
          },
        ],
      },
    });
  });

  it('never calls out when disabled', async () => {
    const fetchFn = jest.fn();
    const client = create(fetchFn, false);

    expect(client.isEnabled()).toBe(false);
    expect(await client.search({ query: 'a', size: 1 })).toEqual({ kind: 'disabled' });
    expect(await client.getPage('/docs/a')).toEqual({ kind: 'disabled' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it.each([
    ['a server error', () => json({}, 503), 'HTTP 503'],
    ['a network error', () => Promise.reject(new Error('getaddrinfo ENOTFOUND')), 'ENOTFOUND'],
    ['a changed response shape', () => json({ nope: true }), 'Unexpected response'],
  ])('reports %s as unavailable', async (_name, respond, reason) => {
    const result = await create(jest.fn().mockImplementation(respond)).search({
      query: 'a',
      size: 1,
    });
    expect(result).toEqual({ kind: 'unavailable', reason: expect.stringContaining(reason) });
  });

  it('gives up on a request that never answers', async () => {
    jest.useFakeTimers();
    try {
      const fetchFn = jest.fn().mockImplementation(
        (_url: string, init: { signal: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () => reject(new Error('aborted')));
          })
      );
      const pending = create(fetchFn).search({ query: 'a', size: 1 });

      await jest.advanceTimersByTimeAsync(10_000);

      expect(await pending).toEqual({ kind: 'unavailable', reason: 'aborted' });
    } finally {
      jest.useRealTimers();
    }
  });

  it('gives up when the headers arrive but the body stalls', async () => {
    jest.useFakeTimers();
    try {
      const fetchFn = jest.fn().mockImplementation((_url: string, init: { signal: AbortSignal }) =>
        Promise.resolve({
          status: 200,
          ok: true,
          headers: new Headers(),
          text: () =>
            new Promise((_resolve, reject) => {
              init.signal.addEventListener('abort', () => reject(new Error('body aborted')));
            }),
        })
      );
      const pending = create(fetchFn).getPage('/docs/a');

      await jest.advanceTimersByTimeAsync(10_000);

      expect(await pending).toEqual({ kind: 'unavailable', reason: 'body aborted' });
    } finally {
      jest.useRealTimers();
    }
  });

  describe('redirects', () => {
    const redirect = (location: string, status = 301) =>
      Promise.resolve(new Response(null, { status, headers: { location } }));

    it('does not let fetch follow redirects on its own', async () => {
      const fetchFn = jest.fn().mockReturnValue(json(searchBody));
      await create(fetchFn).search({ query: 'a', size: 1 });

      expect(fetchFn.mock.calls[0][1].redirect).toBe('manual');
    });

    it('follows a redirect that stays under the docs URL', async () => {
      const fetchFn = jest
        .fn()
        .mockReturnValueOnce(redirect('/docs/solutions/new-home'))
        .mockReturnValueOnce(Promise.resolve(new Response('---\ntitle: Moved\n---\nBody')));

      const result = await create(fetchFn).getPage('/docs/solutions/old-home');

      expect(fetchFn.mock.calls.map(([url]) => url)).toEqual([
        'https://www.elastic.co/docs/solutions/old-home.md',
        'https://www.elastic.co/docs/solutions/new-home',
      ]);
      expect(result).toMatchObject({ kind: 'ok', value: { title: 'Moved' } });
    });

    it.each([
      ['another host', 'https://evil.example/docs/a.md'],
      ['an internal address', 'http://169.254.169.254/latest/meta-data/'],
      ['a path outside the docs', '/blog/a'],
    ])('does not follow a redirect to %s', async (_name, location) => {
      const fetchFn = jest.fn().mockReturnValue(redirect(location));

      const result = await create(fetchFn).getPage('/docs/a');

      expect(result).toEqual({ kind: 'unavailable', reason: 'Redirected away from the docs' });
      expect(fetchFn).toHaveBeenCalledTimes(1);
    });

    it('treats a redirect without a location as unavailable', async () => {
      const fetchFn = jest
        .fn()
        .mockReturnValue(Promise.resolve(new Response(null, { status: 302 })));
      expect(await create(fetchFn).search({ query: 'a', size: 1 })).toEqual({
        kind: 'unavailable',
        reason: 'Redirected away from the docs',
      });
    });

    it('stops after three redirects', async () => {
      const fetchFn = jest.fn().mockImplementation(() => redirect('/docs/loop'));

      const result = await create(fetchFn).getPage('/docs/loop');

      expect(result).toEqual({ kind: 'unavailable', reason: 'Too many redirects' });
      expect(fetchFn).toHaveBeenCalledTimes(4);
    });
  });

  describe('responses that are not read', () => {
    const unread = (status: number, headers: Record<string, string> = {}) => {
      const cancel = jest.fn().mockResolvedValue(undefined);
      const response = {
        status,
        ok: status >= 200 && status < 300,
        headers: new Headers(headers),
        body: { cancel },
      };
      return { cancel, response: Promise.resolve(response) };
    };

    it('cancels the body of a redirect it follows', async () => {
      const redirected = unread(301, { location: '/docs/b' });
      const fetchFn = jest
        .fn()
        .mockReturnValueOnce(redirected.response)
        .mockReturnValueOnce(Promise.resolve(new Response('Body')));

      await create(fetchFn).getPage('/docs/a');

      expect(redirected.cancel).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['a redirect it refuses', 301, { location: 'https://evil.example/a' }],
      ['a redirect without a location', 302, {}],
      ['a missing page', 404, {}],
      ['a server error', 503, {}],
    ])('cancels the body of %s', async (_name, status, headers) => {
      const answer = unread(status, headers);
      const fetchFn = jest.fn().mockReturnValue(answer.response);

      await create(fetchFn).getPage('/docs/a');

      expect(answer.cancel).toHaveBeenCalledTimes(1);
    });

    it('still answers when the body cannot be cancelled', async () => {
      const answer = unread(404);
      answer.cancel.mockRejectedValue(new Error('already locked'));
      const fetchFn = jest.fn().mockReturnValue(answer.response);

      expect(await create(fetchFn).getPage('/docs/a')).toEqual({ kind: 'not_found' });
    });
  });

  it('reads a page from its Markdown URL', async () => {
    const fetchFn = jest
      .fn()
      .mockReturnValue(Promise.resolve(new Response('---\ntitle: Hello\n---\nBody')));
    const result = await create(fetchFn).getPage('/docs/solutions/search/#intro');

    expect(fetchFn.mock.calls[0][0]).toBe('https://www.elastic.co/docs/solutions/search.md');
    expect(result).toMatchObject({ kind: 'ok', value: { title: 'Hello', content: 'Body' } });
  });

  it('does not fetch a page on another host', async () => {
    const fetchFn = jest.fn();
    const result = await create(fetchFn).getPage('https://evil.example/docs/a');

    expect(result).toMatchObject({ kind: 'invalid_input' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('reports a missing page as not found', async () => {
    const fetchFn = jest.fn().mockReturnValue(Promise.resolve(new Response('', { status: 404 })));
    expect(await create(fetchFn).getPage('/docs/missing')).toEqual({ kind: 'not_found' });
  });

  it('encodes the API and operation id in the path', async () => {
    const fetchFn = jest.fn().mockReturnValue(
      json({
        operation: { api: 'elasticsearch', title: 'T', url: '/u', operationId: 'cluster-health' },
      })
    );
    await create(fetchFn).getOperation({
      api: 'elasticsearch',
      operationId: 'cluster-health',
      version: '9',
      includeBody: false,
    });

    const url = new URL(fetchFn.mock.calls[0][0]);
    expect(url.pathname).toBe('/docs/_api/v1/apis/elasticsearch/operations/cluster-health');
    expect(Object.fromEntries(url.searchParams)).toEqual({ version: '9' });
  });
});
