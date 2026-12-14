/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { GRAPH_BASE, MAX_LIST_PAGES, listAllPages, userUrl } from './client';

const getUri = ({ url, params }: { url?: string; params?: Record<string, string> }) => {
  const u = new URL(url ?? '');
  Object.entries(params ?? {}).forEach(([k, v]) => u.searchParams.set(k, v));
  return u.href;
};

const createContext = () => {
  const get = jest.fn();
  const ctx = {
    client: { get, getUri },
    log: { debug: jest.fn(), warn: jest.fn() },
  } as unknown as ActionContext;
  return { ctx, get };
};

describe('userUrl', () => {
  it('encodes a guest userPrincipalName', () => {
    expect(userUrl('alice_contoso.com#EXT#@fabrikam.onmicrosoft.com')).toBe(
      `${GRAPH_BASE}/users/alice_contoso.com%23EXT%23%40fabrikam.onmicrosoft.com`
    );
  });

  it('keeps a slash inside the path segment', () => {
    expect(userUrl('a/../../organization')).toBe(`${GRAPH_BASE}/users/a%2F..%2F..%2Forganization`);
  });
});

describe('listAllPages', () => {
  const url = `${GRAPH_BASE}/oauth2PermissionGrants`;

  it('returns a single page without truncation', async () => {
    const { ctx, get } = createContext();
    get.mockResolvedValueOnce({ data: { value: [{ id: 'a' }] } });

    await expect(listAllPages(ctx, url, { $filter: "clientId eq 'x'" })).resolves.toEqual({
      value: [{ id: 'a' }],
      truncated: false,
    });
    expect(get).toHaveBeenCalledWith(url, { params: { $filter: "clientId eq 'x'" } });
  });

  it('follows nextLink as-is without re-sending params', async () => {
    const { ctx, get } = createContext();
    const nextLink = `${url}?$filter=clientId+eq+'x'&$skiptoken=abc`;
    get
      .mockResolvedValueOnce({ data: { value: [{ id: 'a' }], '@odata.nextLink': nextLink } })
      .mockResolvedValueOnce({ data: { value: [{ id: 'b' }] } });

    await expect(listAllPages(ctx, url, { $filter: "clientId eq 'x'" })).resolves.toEqual({
      value: [{ id: 'a' }, { id: 'b' }],
      truncated: false,
    });
    expect(get).toHaveBeenNthCalledWith(2, new URL(nextLink).href);
  });

  it('stops at the page cap and reports truncated', async () => {
    const { ctx, get } = createContext();
    get.mockResolvedValue({
      data: { value: [{ id: 'x' }], '@odata.nextLink': `${url}?$skiptoken=n` },
    });

    const result = await listAllPages(ctx, url);
    expect(result.truncated).toBe(true);
    expect(result.value).toHaveLength(MAX_LIST_PAGES);
    expect(get).toHaveBeenCalledTimes(MAX_LIST_PAGES);
  });

  it.each([
    ['absolute', 'https://evil.example/v1.0/oauth2PermissionGrants?$skiptoken=abc'],
    ['protocol-relative', '//evil.example/v1.0/oauth2PermissionGrants?$skiptoken=abc'],
  ])('does not follow an off-origin %s nextLink', async (_kind, nextLink) => {
    const { ctx, get } = createContext();
    get.mockResolvedValueOnce({ data: { value: [{ id: 'a' }], '@odata.nextLink': nextLink } });

    await expect(listAllPages(ctx, url)).resolves.toEqual({
      value: [{ id: 'a' }],
      truncated: true,
    });
    expect(get).toHaveBeenCalledTimes(1);
  });
});
