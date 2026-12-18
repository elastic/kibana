/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { checkNextLink, getPage, userUrl, withGraphError } from './client';
import type { ActionContext } from '../../connector_spec';

describe('userUrl', () => {
  it('puts the mailbox in one encoded path segment', () => {
    expect(userUrl('analyst@contoso.com')).toBe(
      'https://graph.microsoft.com/v1.0/users/analyst%40contoso.com'
    );
    expect(userUrl('a/b?c#d')).toBe('https://graph.microsoft.com/v1.0/users/a%2Fb%3Fc%23d');
  });

  it("uses the users('...') key form for a user principal name that starts with $", () => {
    expect(userUrl('$analyst@contoso.com')).toBe(
      "https://graph.microsoft.com/v1.0/users('%24analyst%40contoso.com')"
    );
    expect(userUrl("$o'brien@contoso.com")).toBe(
      "https://graph.microsoft.com/v1.0/users('%24o''brien%40contoso.com')"
    );
  });
});

describe('checkNextLink', () => {
  const messages = /\/messages$/;

  it('accepts the Graph link of the same collection, in either user path form', () => {
    const a = 'https://graph.microsoft.com/v1.0/users/u1/messages?$skip=10&$top=10';
    const b = "https://graph.microsoft.com/v1.0/users('u1')/messages?$skiptoken=abc";
    expect(checkNextLink(a, messages)).toBe(a);
    expect(checkNextLink(b, messages)).toContain("/users('u1')/messages?");
  });

  it.each([
    ['another host', 'https://evil.example/v1.0/users/u1/messages'],
    ['plain http', 'http://graph.microsoft.com/v1.0/users/u1/messages'],
    ['another API version', 'https://graph.microsoft.com/beta/users/u1/messages'],
    ['another collection', 'https://graph.microsoft.com/v1.0/users/u1/mailFolders'],
    ['a host with credentials', 'https://graph.microsoft.com@evil.example/v1.0/users/u1/messages'],
    ['not a URL', 'users/u1/messages'],
  ])('refuses %s', (_name, link) => {
    expect(() => checkNextLink(link, messages)).toThrow(
      'nextLink must be the @odata.nextLink returned by the previous page of the same action'
    );
  });
});

describe('getPage', () => {
  const get = jest.fn();
  const ctx = { client: { get } } as unknown as ActionContext;
  beforeEach(() => get.mockReset().mockResolvedValue({ data: { value: [] } }));

  it('sends the first page with its params and headers', async () => {
    const options = { params: { $top: 5 }, headers: { ConsistencyLevel: 'eventual' } };
    await getPage(ctx, 'https://graph.microsoft.com/v1.0/users', options, undefined, /\/users$/);
    expect(get).toHaveBeenCalledWith('https://graph.microsoft.com/v1.0/users', options);
  });

  it('follows the nextLink as it is, keeping only the headers', async () => {
    const link = 'https://graph.microsoft.com/v1.0/users?$skiptoken=abc';
    await getPage(
      ctx,
      'https://graph.microsoft.com/v1.0/users',
      { params: { $top: 5 }, headers: { ConsistencyLevel: 'eventual' } },
      link,
      /\/users$/
    );
    expect(get).toHaveBeenCalledWith(link, { headers: { ConsistencyLevel: 'eventual' } });
  });

  it('sends no request for a nextLink of another host', async () => {
    await expect(
      getPage(ctx, 'u', {}, 'https://evil.example/v1.0/users', /\/users$/)
    ).rejects.toThrow('nextLink must be');
    expect(get).not.toHaveBeenCalled();
  });
});

describe('withGraphError', () => {
  const axiosError = (status: number, data: unknown) =>
    Object.assign(new Error(`Request failed with status code ${status}`), {
      isAxiosError: true,
      response: { status, data, headers: { 'retry-after': '10' } },
    });

  it('adds the Graph error code and message and rethrows the same error', () => {
    const error = axiosError(404, {
      error: { code: 'ErrorItemNotFound', message: 'The specified object was not found.' },
    });
    expect(() => withGraphError(error)).toThrow(error);
    expect(error.message).toBe(
      'Request failed with status code 404: ErrorItemNotFound: The specified object was not found.'
    );
    expect(error.response.headers['retry-after']).toBe('10');
  });

  it('leaves the message as it is when the body has no Graph error', () => {
    const error = axiosError(503, '');
    expect(() => withGraphError(error)).toThrow('Request failed with status code 503');
    expect(error.message).toBe('Request failed with status code 503');
  });

  it('rethrows an error that is not an HTTP error unchanged', () => {
    const error = new Error('socket hang up');
    expect(() => withGraphError(error)).toThrow('socket hang up');
  });
});
