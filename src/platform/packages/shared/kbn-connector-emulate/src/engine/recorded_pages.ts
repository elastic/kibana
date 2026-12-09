/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { cloneDeep, get, isEqual, last, maxBy, omit, toPath, unset } from 'lodash';
import type { ContractRequest } from '../contract/types';
import { isRecord } from '../schema/schema_walk';
import type { RequestParameters } from './page_request';
import {
  asCursor,
  getItems,
  parameterLocation,
  readPageSize,
  readParameter,
  readStart,
  requestOf,
  toCursor,
} from './page_request';
import type { PaginationDescriptor } from './pagination_descriptor';
import type { RequestMatcher } from './request_match';
import { countConditions, matchesRequest } from './request_match';
import type { RecordedExchange, StoredResponse } from './response_engine';

export interface RecordedCollection {
  readonly items: readonly unknown[];
  /** The position each recorded cursor points at. */
  readonly positions: ReadonlyMap<string, number>;
  /** The recorded cursor for each position, issued instead of the mock's own. */
  readonly cursors: ReadonlyMap<number, string>;
}

/** A recorded collection, and the requests it answers: its recordings' non-paging values. */
export interface ScopedCollection {
  readonly scope: RequestMatcher;
  readonly recorded: RecordedCollection;
}

const LINK_NEXT = /<([^>]+)>[^,]*rel="?next"?/;

// The cursor a recorded response hands to the next request, wherever the vendor puts it.
const readRecordedNext = (
  pagination: PaginationDescriptor,
  { headers = {}, body }: StoredResponse
): unknown => {
  const header = (name: string) =>
    Object.entries(headers).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];
  let url: unknown;
  if (pagination.style === 'cursor') {
    const { in: nextIn = 'body', itemsPath, nextPath } = pagination.response;
    if (nextIn === 'header') {
      return header(nextPath);
    }
    if (nextIn === 'body') {
      return isRecord(body) ? get(body, nextPath) : undefined;
    }
    const items = getItems(body, itemsPath);
    const held: unknown = Array.isArray(items) ? get(last(items), nextPath) : undefined;
    return toCursor(held);
  } else if (pagination.style === 'link') {
    url = LINK_NEXT.exec(header('link') ?? '')?.[1];
  } else if (pagination.style === 'next_url') {
    url = isRecord(body) ? get(body, pagination.response.nextPath) : undefined;
  }
  const request = requestOf(pagination);
  if (typeof url !== 'string' || !('cursorParam' in request)) {
    return undefined;
  }
  try {
    return new URL(url).searchParams.get(request.cursorParam) ?? undefined;
  } catch {
    return undefined;
  }
};

interface RecordedPage {
  readonly items: readonly unknown[];
  /** The vendor cursor the page was requested with; its start comes from the page before. */
  readonly cursor?: string;
  readonly start?: number;
  readonly next: unknown;
}

const readRecordedPage = (
  pagination: PaginationDescriptor,
  { request = {}, response }: RecordedExchange
): RecordedPage[] => {
  const items = getItems(response.body, pagination.response.itemsPath);
  if (!Array.isArray(items)) {
    return [];
  }
  const parameters: RequestParameters = {
    query: request.query ?? {},
    headers: Object.fromEntries(
      Object.entries(request.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value])
    ),
    body: request.body,
  };
  const read = (name: string) => readParameter(parameters, parameterLocation(pagination), name);
  const pageRequest = requestOf(pagination);
  const cursor = 'cursorParam' in pageRequest ? asCursor(read(pageRequest.cursorParam)) : '';
  const next = readRecordedNext(pagination, response);
  return typeof cursor === 'string' && cursor !== ''
    ? [{ items, cursor, next }]
    : [{ items, start: readStart(pageRequest, read, readPageSize(pagination, read)), next }];
};

/**
 * Joins the recorded pages of an operation into one collection. A page requested with a vendor
 * cursor starts where the page that returned that cursor ended; pages whose start can't be
 * placed right after the pages before them are left out.
 */
const readRecordedCollection = (
  pagination: PaginationDescriptor,
  exchanges: readonly RecordedExchange[]
): RecordedCollection | undefined => {
  const pages = exchanges.flatMap((exchange) => readRecordedPage(pagination, exchange));
  const positions = new Map<string, number>();
  const starts = new Map<RecordedPage, number>();
  let placed = true;
  while (placed) {
    placed = false;
    for (const page of pages) {
      const start =
        page.start ?? (page.cursor === undefined ? undefined : positions.get(page.cursor));
      if (start !== undefined && !starts.has(page)) {
        starts.set(page, start);
        placed = true;
        if (typeof page.next === 'string' && page.next !== '' && !positions.has(page.next)) {
          positions.set(page.next, start + page.items.length);
        }
      }
    }
  }
  const items: unknown[] = [];
  [...starts]
    .sort(([, a], [, b]) => a - b)
    .forEach(([page, start]) => {
      if (start === items.length) {
        items.push(...page.items);
      }
    });
  if (items.length === 0) {
    return undefined;
  }
  const reachable = [...positions].filter(([, position]) => position <= items.length);
  return {
    items,
    positions: new Map(reachable),
    cursors: new Map(reachable.reverse().map(([cursor, position]) => [position, cursor])),
  };
};

const pagingParameters = (pagination: PaginationDescriptor): string[] => {
  const request = requestOf(pagination);
  const selector =
    'cursorParam' in request
      ? request.cursorParam
      : 'offsetParam' in request
        ? request.offsetParam
        : request.pageParam;
  return request.sizeParam === undefined ? [selector] : [selector, request.sizeParam];
};

// Removes a body parameter and the objects it leaves empty, so a body that only sends `page` for
// its `page.cursor` compares equal to one that doesn't send `page` at all.
const removeBodyParameter = (body: object, name: string) => {
  unset(body, name);
  const parents = toPath(name).slice(0, -1);
  for (let depth = parents.length; depth > 0; depth--) {
    const parent = parents.slice(0, depth);
    const value = get(body, parent);
    if (!isRecord(value) || Object.keys(value).length > 0) {
      return;
    }
    unset(body, parent);
  }
};

// What sets a recording's collection apart from the operation's others: its path parameters, and
// its query and body without the parameters that select a page.
const toRecordedScope = (
  pagination: PaginationDescriptor,
  { request: { pathParameters = {}, query = {}, body } = {} }: RecordedExchange
): RequestMatcher => {
  const names = pagingParameters(pagination);
  const location = parameterLocation(pagination);
  const scopedQuery = location === 'query' ? omit(query, names) : query;
  const scopedBody = location === 'body' && isRecord(body) ? cloneDeep(body) : body;
  if (location === 'body' && isRecord(scopedBody)) {
    names.forEach((name) => removeBodyParameter(scopedBody, name));
  }
  const hasBody =
    scopedBody !== undefined && !(isRecord(scopedBody) && Object.keys(scopedBody).length === 0);
  return {
    ...(Object.keys(pathParameters).length > 0 ? { path: pathParameters } : {}),
    ...(Object.keys(scopedQuery).length > 0 ? { query: scopedQuery } : {}),
    ...(hasBody ? { body: scopedBody } : {}),
  };
};

export const readRecordedCollections = (
  pagination: PaginationDescriptor,
  exchanges: readonly RecordedExchange[]
): ScopedCollection[] => {
  const groups: Array<{ scope: RequestMatcher; exchanges: RecordedExchange[] }> = [];
  for (const exchange of exchanges) {
    const scope = toRecordedScope(pagination, exchange);
    const group = groups.find((candidate) => isEqual(candidate.scope, scope));
    if (group) {
      group.exchanges.push(exchange);
    } else {
      groups.push({ scope, exchanges: [exchange] });
    }
  }
  return groups.flatMap(({ scope, exchanges: own }) => {
    const recorded = readRecordedCollection(pagination, own);
    return recorded ? [{ scope, recorded }] : [];
  });
};

// The most specific collection whose scope the request meets, else the operation's first, as
// with the recording a request gets.
export const selectCollection = (
  collections: readonly ScopedCollection[],
  request: ContractRequest
): RecordedCollection | undefined =>
  (
    maxBy(
      collections.filter(({ scope }) => matchesRequest(scope, request)),
      ({ scope }) => countConditions(scope)
    ) ?? collections[0]
  )?.recorded;
