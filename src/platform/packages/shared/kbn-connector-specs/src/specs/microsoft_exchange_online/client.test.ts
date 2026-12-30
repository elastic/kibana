/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getPage, nextLinkCursor, userUrl, withGraphError } from './client';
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

describe('nextLinkCursor', () => {
  it('takes only the paging position, whatever else the link carries', () => {
    expect(
      nextLinkCursor(
        'https://graph.microsoft.com/v1.0/users/u1/messages?$skip=10&$top=10&$select=id,body'
      )
    ).toEqual({ $skip: '10' });
    expect(
      nextLinkCursor(
        "https://graph.microsoft.com/v1.0/users('u1')/messages?$skiptoken=abc&$select=body"
      )
    ).toEqual({ $skiptoken: 'abc' });
  });

  it.each([
    ['another host', 'https://evil.example/v1.0/users?$skiptoken=a'],
    ['plain http', 'http://graph.microsoft.com/v1.0/users?$skiptoken=a'],
    ['another API version', 'https://graph.microsoft.com/beta/users?$skiptoken=a'],
    ['a host with credentials', 'https://graph.microsoft.com@evil.example/v1.0/users?$skiptoken=a'],
    ['not a URL', 'users?$skiptoken=a'],
    ['no paging position', 'https://graph.microsoft.com/v1.0/users/u1/messages?$select=id,body'],
    ['a $skip that is not a number', 'https://graph.microsoft.com/v1.0/users?$skip=10;drop'],
  ])('refuses %s', (_name, link) => {
    expect(() => nextLinkCursor(link)).toThrow(
      'nextLink must be the @odata.nextLink returned by the previous page of the same action'
    );
  });
});

describe('getPage', () => {
  const get = jest.fn();
  const ctx = { client: { get } } as unknown as ActionContext;
  const URL_ = 'https://graph.microsoft.com/v1.0/users/u1/messages';
  beforeEach(() => get.mockReset().mockResolvedValue({ data: { value: [] } }));

  it('sends the first page with its params and headers', async () => {
    const options = { params: { $top: 5 }, headers: { ConsistencyLevel: 'eventual' } };
    await getPage(ctx, URL_, options, undefined);
    expect(get).toHaveBeenCalledWith(URL_, options);
  });

  it("sends the action's own URL and params with only the paging position from the link", async () => {
    await getPage(
      ctx,
      URL_,
      { params: { $top: 5, $select: 'id,subject' }, headers: { ConsistencyLevel: 'eventual' } },
      'https://graph.microsoft.com/v1.0/users/OTHER/chats/c1/messages?$skip=5&$select=id,body'
    );
    expect(get).toHaveBeenCalledWith(URL_, {
      params: { $top: 5, $select: 'id,subject', $skip: '5' },
      headers: { ConsistencyLevel: 'eventual' },
    });
  });

  it('sends no request for a link of another host', async () => {
    await expect(getPage(ctx, URL_, {}, 'https://evil.example/v1.0/users?$skip=1')).rejects.toThrow(
      'nextLink must be'
    );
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
