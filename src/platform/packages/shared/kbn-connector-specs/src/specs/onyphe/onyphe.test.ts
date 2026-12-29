/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { AxiosError } from 'axios';
import type { AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import type { z } from '@kbn/zod/v4';
import type { ActionContext } from '../../connector_spec';
import { Onyphe } from './onyphe';
import { GetBestMatchInputSchema, GetSummaryInputSchema, SearchInputSchema } from './types';

const ONYPHE_URL = 'https://www.onyphe.io/api/v2';
const API_KEY = 'secret-api-key';

/** A result of the search example in the OpenAPI file of ONYPHE, shortened. */
const SCAN = {
  '@category': 'ctiscan',
  ip: { dest: '192.0.2.10' },
  tcp: { dest: 443 },
  app: { protocol: 'http' },
  seen_date: '2026-10-20',
};

/** The envelope of every ONYPHE response. myip is the address of the caller. */
const envelope = (results: unknown[], fields: Record<string, unknown> = {}) => ({
  count: results.length,
  error: 0,
  max_page: 1,
  myip: '198.51.100.1',
  page: 1,
  page_size: 10,
  results,
  status: 'ok',
  text: 'Success',
  took: 0.081,
  total: results.length,
  ...fields,
});

/** The envelope of a failure, from the same OpenAPI file. */
const failure = (error: number, text: string) => ({
  count: 0,
  error,
  myip: '198.51.100.1',
  status: 'nok',
  text,
  took: 0,
  total: 0,
});

const mockGet = jest.fn();
const ctx = { client: { get: mockGet } } as unknown as ActionContext;

/** Runs an action the way the framework does: input through the schema, then the handler. */
const run = async (name: string, input: Record<string, unknown>) => {
  const action = Onyphe.actions[name];
  return action.handler(ctx, action.input.parse(input));
};

const respond = (data: unknown) => mockGet.mockResolvedValueOnce({ status: 200, data });

/** An axios error holds the request, with the API key in its headers. */
const httpError = (status: number, data?: unknown) => {
  const config = { headers: { Authorization: `Bearer ${API_KEY}` } };
  return new AxiosError(
    `Request failed with status code ${status}`,
    AxiosError.ERR_BAD_REQUEST,
    config as unknown as InternalAxiosRequestConfig,
    undefined,
    { status, data } as AxiosResponse
  );
};

/** One input for each action. */
const CALLS: Array<[string, Record<string, unknown>]> = [
  ['search', { query: 'category:ctiscan ip.dest:192.0.2.10' }],
  ['getSummary', { type: 'ip', value: '192.0.2.10' }],
  ['getBestMatch', { category: 'threatlist', ip: '192.0.2.10' }],
  ['getAccount', {}],
];

const accepts = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success;

describe('Onyphe', () => {
  beforeEach(() => {
    mockGet.mockReset();
  });

  it('only reads, for agents and for workflows', () => {
    const rows = Object.entries(Onyphe.actions).map(([name, { isTool, scope }]) => [
      name,
      isTool,
      scope,
    ]);
    expect(rows).toEqual(CALLS.map(([name]) => [name, true, 'read']));
    expect(Onyphe.metadata).toMatchObject({
      id: '.onyphe',
      displayName: 'ONYPHE',
      minimumLicense: 'enterprise',
      isTechnicalPreview: true,
      supportedFeatureIds: ['agentBuilder', 'workflows'],
    });
  });

  it('sends the API key as a bearer token', () => {
    expect(Onyphe.auth?.types).toEqual([expect.objectContaining({ type: 'bearer' })]);
  });

  describe('search', () => {
    it('reads the first 10 results at the exact path, which ends with a slash', async () => {
      respond(envelope([SCAN], { max_page: 5, total: 42 }));
      await expect(
        run('search', { query: 'category:ctiscan ip.dest:192.0.2.10' })
      ).resolves.toStrictEqual({ total: 42, count: 1, page: 1, maxPage: 5, results: [SCAN] });
      expect(mockGet.mock.calls).toEqual([
        [
          'https://www.onyphe.io/api/v2/search/',
          { params: { q: 'category:ctiscan ip.dest:192.0.2.10', page: 1, size: 10 } },
        ],
      ]);
    });

    it('sends the page and the size', async () => {
      respond(envelope([SCAN], { page: 3 }));
      await expect(
        run('search', { query: 'category:ctiscan', page: 3, size: 50 })
      ).resolves.toMatchObject({ page: 3 });
      expect(mockGet.mock.calls[0][1]).toEqual({
        params: { q: 'category:ctiscan', page: 3, size: 50 },
      });
    });

    it('removes the line break at the end of a YAML block', async () => {
      respond(envelope([]));
      await run('search', { query: 'category:ctiscan ip.dest:192.0.2.10\n' });
      expect(mockGet.mock.calls[0][1].params.q).toBe('category:ctiscan ip.dest:192.0.2.10');
    });

    it('returns an empty list when nothing matches, without maxPage if ONYPHE gives none', async () => {
      respond(envelope([], { max_page: undefined }));
      await expect(run('search', { query: 'category:ctiscan' })).resolves.toEqual({
        total: 0,
        count: 0,
        page: 1,
        results: [],
      });
    });

    it('refuses a page past the ceiling before any request', async () => {
      await expect(run('search', { query: 'category:ctl', page: 2, size: 6000 })).rejects.toThrow(
        'page x size must not exceed 10,000: ONYPHE cannot page further. Narrow the query instead.'
      );
      expect(mockGet).not.toHaveBeenCalled();
    });
  });

  describe('getSummary', () => {
    it.each([
      ['ip', '192.0.2.10', '/summary/ip/192.0.2.10'],
      ['ip', '2001:db8::1', '/summary/ip/2001%3Adb8%3A%3A1'],
      ['domain', 'example.com', '/summary/domain/example.com'],
      ['hostname', 'www.example.com\n', '/summary/hostname/www.example.com'],
      ['domain', 'example.com/../../user', '/summary/domain/example.com%2F..%2F..%2Fuser'],
    ])('reads the summary of the %s %j', async (type, value, path) => {
      respond(envelope([{ '@category': 'whois' }], { total: 431928 }));
      await expect(run('getSummary', { type, value })).resolves.toStrictEqual({
        total: 431928,
        count: 1,
        results: [{ '@category': 'whois' }],
      });
      expect(mockGet.mock.calls).toEqual([[`${ONYPHE_URL}${path}`, { params: undefined }]]);
    });
  });

  describe('getBestMatch', () => {
    it.each([
      ['threatlist', '192.0.2.10', '/simple/threatlist/best/192.0.2.10'],
      ['geoloc', '192.0.2.10', '/simple/geoloc/best/192.0.2.10'],
      ['inetnum', '192.0.2.10', '/simple/inetnum/best/192.0.2.10'],
      ['whois', '2001:db8::1', '/simple/whois/best/2001%3Adb8%3A%3A1'],
    ])('reads the best match in %s for %s', async (category, ip, path) => {
      // The example of ONYPHE has one result and a total of 20, so total is left out.
      respond(envelope([{ '@category': category }], { total: 20 }));
      await expect(run('getBestMatch', { category, ip })).resolves.toStrictEqual({
        count: 1,
        results: [{ '@category': category }],
      });
      expect(mockGet.mock.calls).toEqual([[`${ONYPHE_URL}${path}`, { params: undefined }]]);
    });
  });

  describe('getAccount', () => {
    it('returns a fixed list of fields, never the API key or the customer', async () => {
      const license = {
        view: 'Griffin View',
        enddate: '2027-01-31',
        credits: 0,
        history: '7M',
        oqlversion: 2,
        categories: ['ctiscan', 'datascan'],
        functions: ['fields', 'since'],
        apis: ['search', 'summary'],
      };
      respond(
        envelope([
          {
            ...license,
            '@category': 'user',
            apikey: API_KEY,
            customer: { name: 'Example' },
            licensename: 'Example license',
            newfield: API_KEY,
          },
        ])
      );
      await expect(run('getAccount', {})).resolves.toStrictEqual(license);
      expect(mockGet.mock.calls).toEqual([[`${ONYPHE_URL}/user`, { params: undefined }]]);
    });
  });

  describe('every action', () => {
    it.each(CALLS)('%s leaves out myip, the public address of Kibana', async (name, input) => {
      respond(envelope([SCAN]));
      expect(JSON.stringify(await run(name, input))).not.toContain('myip');
    });

    it.each(CALLS)('%s keeps a refusal and adds the text of ONYPHE', async (name, input) => {
      const error = httpError(400, failure(12, 'access denied: filter not allowed: foo'));
      mockGet.mockRejectedValueOnce(error);
      await expect(run(name, input)).rejects.toBe(error);
      expect(error.message).toBe(
        'Request failed with status code 400: access denied: filter not allowed: foo'
      );
      expect(error.message).not.toContain(API_KEY);
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it.each([
      [429, undefined],
      [502, '<html>Bad gateway</html>'],
    ])('keeps a %s without a text from ONYPHE as it is', async (status, data) => {
      const error = httpError(status, data);
      mockGet.mockRejectedValueOnce(error);
      await expect(run('search', { query: 'category:ctiscan' })).rejects.toBe(error);
      expect(error.message).toBe(`Request failed with status code ${status}`);
      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it.each(CALLS)('%s fails on a failure sent with HTTP 200', async (name, input) => {
      respond(failure(12, 'unknown function: foo'));
      await expect(run(name, input)).rejects.toThrow(
        'ONYPHE did not confirm that the request succeeded: unknown function: foo'
      );
    });

    describe.each([
      ['a web page', '<html><title>Sign in</title></html>'],
      ['the JSON of another service', { results: [], total: 0 }],
      ['an empty body', ''],
    ])('on %s sent with HTTP 200', (_, body) => {
      it.each(CALLS)('%s fails', async (name, input) => {
        respond(body);
        await expect(run(name, input)).rejects.toThrow(
          'ONYPHE did not confirm that the request succeeded: the response does not have the expected format. Check whether a proxy or a portal responded instead.'
        );
      });
    });
  });

  describe('test', () => {
    it('reads the license of the API key', async () => {
      respond(envelope([{ '@category': 'user' }]));
      await expect(Onyphe.test?.handler(ctx)).resolves.toEqual({ message: 'Connected to ONYPHE' });
      expect(Onyphe.test?.enabled).toBe(true);
      expect(mockGet.mock.calls).toEqual([[`${ONYPHE_URL}/user`, { params: undefined }]]);
    });

    it('fails when ONYPHE refuses the API key', async () => {
      mockGet.mockRejectedValueOnce(httpError(400, failure(14, 'No more credit')));
      await expect(Onyphe.test?.handler(ctx)).rejects.toThrow(
        'Request failed with status code 400: No more credit'
      );
    });
  });
});

describe('ONYPHE input schemas', () => {
  it.each([
    [undefined, false],
    ['', false],
    [' \n', false],
    ['a'.repeat(2000), true],
    ['a'.repeat(2001), false],
  ])('checks the query (%#)', (query, accepted) => {
    expect(accepts(SearchInputSchema, { query })).toBe(accepted);
  });

  it.each([
    [{ page: 1, size: 1 }, true],
    [{ page: 1, size: 10_000 }, true],
    [{ page: 1000, size: 10 }, true],
    [{ page: 1000 }, true],
    [{ page: 1001 }, false],
    [{ page: 2, size: 6000 }, false],
    [{ page: 0 }, false],
    [{ page: 1.5 }, false],
    [{ size: 0 }, false],
    [{ size: 10_001 }, false],
  ])('checks the page and the size %j', (input, accepted) => {
    expect(accepts(SearchInputSchema, { query: 'category:ctiscan', ...input })).toBe(accepted);
  });

  it.each([
    [{ type: 'hostname', value: 'a'.repeat(253) }, true],
    [{ type: 'hostname', value: 'a'.repeat(254) }, false],
    [{ type: 'ip', value: '' }, false],
    [{ type: 'ip', value: '.' }, false],
    [{ type: 'ip', value: '..' }, false],
    [{ type: 'ip', value: ' ..\n' }, false],
    [{ type: 'url', value: 'example.com' }, false],
    [{ value: 'example.com' }, false],
  ])('checks the asset (%#)', (input, accepted) => {
    expect(accepts(GetSummaryInputSchema, input)).toBe(accepted);
  });

  it.each([
    ['threatlist', '192.0.2.10', true],
    ['threatlist', '2001:db8::1', true],
    ['threatlist', 'example.com', false],
    ['threatlist', '192.0.2.0/24', false],
    ['threatlist', '192.0.2.10\n', false],
    ['threatlist', '..', false],
    ['resolver', '192.0.2.10', false],
  ])('checks the best match in %s for %j', (category, ip, accepted) => {
    expect(accepts(GetBestMatchInputSchema, { category, ip })).toBe(accepted);
  });

  it.each(CALLS)('%s refuses an input that it does not know', (name, input) => {
    const { input: schema } = Onyphe.actions[name];
    expect(accepts(schema, input)).toBe(true);
    expect(accepts(schema, { ...input, other: true })).toBe(false);
  });
});
