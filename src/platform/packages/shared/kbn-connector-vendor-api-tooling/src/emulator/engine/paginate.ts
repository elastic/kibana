/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { set } from '@kbn/safer-lodash-set';
import { cloneDeep, get, last, unset } from 'lodash';
import type { ContractRequest, ContractResponse, Responder } from '../contract/types';
import type { ContractOperation } from '../contract/operation';
import { isRecord } from '../schema/schema_walk';
import {
  decodeCursor,
  decodeLastItemCursor,
  encodeCursor,
  getItems,
  NUMERIC_CURSOR_BASE,
  parameterLocation,
  readPageSize,
  readParameter,
  readStart,
  requestOf,
  toCursor,
  toNextUrl,
} from './page_request';
import type {
  PaginationDescriptor,
  PaginationEnd,
  PaginationOptions,
} from './pagination_descriptor';
import type { RecordedCollection } from './recorded_pages';
import { readRecordedCollections, selectCollection } from './recorded_pages';
import type { ResponseEngine } from './response_engine';
import { shiftDigits } from './shift_digits';
import { createOperationIndex } from './stored_responses';
import { JSON_HEADERS } from '../contract/json_headers';

const DEFAULT_COLLECTION_SIZE = 3;

const withoutHeader = (
  headers: Readonly<Record<string, string>> = {},
  name: string
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(headers).filter(([key]) => key.toLowerCase() !== name.toLowerCase())
  );

const withHeader = (
  headers: Readonly<Record<string, string>> | undefined,
  name: string,
  value: string | undefined
): Record<string, string> =>
  value === undefined
    ? withoutHeader(headers, name)
    : { ...withoutHeader(headers, name), [name.toLowerCase()]: value };

// Copies of the template item, with distinct `id`s so handlers that dedupe or key by ID see
// every item. The first string id is changed too, as a sampled one equals the item's other
// sampled strings. String ids are counted up in their digits, so they keep the format or pattern
// the schema gives them.
const buildCollection = (template: unknown, size: number): unknown[] =>
  Array.from({ length: size }, (_, index) => {
    const item = cloneDeep(template);
    if (isRecord(item) && typeof item.id === 'number') {
      item.id = item.id + index;
    } else if (isRecord(item) && typeof item.id === 'string') {
      item.id = shiftDigits(item.id, index + 1) ?? `${item.id}-${index + 1}`;
    }
    return item;
  });

// Recorded items, cut to `size` or padded with copies of the last one.
const resize = (items: readonly unknown[], size: number | undefined): unknown[] =>
  size === undefined || size <= items.length
    ? items.slice(0, size)
    : [...items, ...buildCollection(items[items.length - 1], size - items.length + 1).slice(1)];

// The items with the cursor for `position` written over the value at `path` in the last one, in
// that value's shape: a one-element array, a number or else a string.
const withLastItemCursor = (
  items: readonly unknown[],
  { path, position, recorded }: { path: string; position: number; recorded?: string }
): readonly unknown[] => {
  const item = cloneDeep(last(items));
  if (!isRecord(item)) {
    return items;
  }
  const held: unknown = get(item, path);
  // A replayed item already holds its recorded cursor, in the vendor's own shape.
  if (recorded !== undefined && toCursor(held) === recorded) {
    return items;
  }
  if (typeof held === 'number') {
    set(item, path, Number(recorded ?? NUMERIC_CURSOR_BASE + position));
  } else {
    const cursor = recorded ?? encodeCursor(position);
    set(item, path, Array.isArray(held) ? [cursor] : cursor);
  }
  return [...items.slice(0, -1), item];
};

const BAD_CURSOR: ContractResponse = {
  statusCode: 400,
  headers: JSON_HEADERS,
  body: { title: 'Bad Request', detail: 'The cursor was not issued by this API' },
};

// Writes the next-page value at `path`, or the vendor's end signal when there is none.
const setNext = (
  body: object,
  path: string,
  next: string | undefined,
  end: PaginationEnd = 'missing'
) => {
  if (next !== undefined) {
    set(body, path, next);
  } else if (end === 'missing') {
    unset(body, path);
  } else {
    set(body, path, end === 'null' ? null : '');
  }
};

const paginate = (
  {
    pagination,
    collectionSize,
    recorded,
  }: {
    pagination: PaginationDescriptor;
    collectionSize: number | undefined;
    recorded: RecordedCollection | undefined;
  },
  request: ContractRequest,
  response: ContractResponse
): ContractResponse => {
  const { body } = response;
  const { itemsPath } = pagination.response;
  const template = getItems(body, itemsPath);
  if (!Array.isArray(template) || (template.length === 0 && !recorded)) {
    return response;
  }
  const read = (name: string) => readParameter(request, parameterLocation(pagination), name);
  const size = readPageSize(pagination, read);
  const collection = recorded
    ? resize(recorded.items, collectionSize)
    : buildCollection(template[0], collectionSize ?? DEFAULT_COLLECTION_SIZE);
  const lastItemPath =
    pagination.style === 'cursor' && pagination.response.in === 'last_item'
      ? pagination.response.nextPath
      : undefined;
  const start = readStart(requestOf(pagination), read, size, {
    recordedPositions: recorded?.positions,
    decode:
      lastItemPath === undefined
        ? decodeCursor
        : (cursor) => decodeLastItemCursor(cursor, { collection, path: lastItemPath }),
  });
  if (start === undefined) {
    return BAD_CURSOR;
  }

  const cursorAt = (position: number) => recorded?.cursors.get(position) ?? encodeCursor(position);
  const slice = collection.slice(start, start + size);
  // A last item's cursor points past it, on the last page too: the next page is then empty.
  const items =
    lastItemPath === undefined
      ? slice
      : withLastItemCursor(slice, {
          path: lastItemPath,
          position: start + slice.length,
          recorded: recorded?.cursors.get(start + slice.length),
        });
  const page: object =
    itemsPath === '' || !isRecord(body) ? items : set(cloneDeep(body), itemsPath, items);
  const inBody = !Array.isArray(page);
  const next = start + size < collection.length ? start + size : undefined;
  const cursor = next === undefined ? undefined : cursorAt(next);
  const nextUrl =
    next === undefined || cursor === undefined
      ? undefined
      : toNextUrl(request, requestOf(pagination), { start: next, size, cursor });
  let { headers } = response;

  switch (pagination.style) {
    case 'cursor': {
      const { in: nextIn = 'body', nextPath, hasMorePath } = pagination.response;
      if (nextIn === 'body') {
        if (inBody) {
          setNext(page, nextPath, cursor, pagination.end);
        }
      } else if (nextIn === 'header') {
        const atEnd = pagination.end === 'empty_string' ? '' : undefined;
        headers = withHeader(headers, nextPath, cursor ?? atEnd);
      }
      if (hasMorePath && inBody) {
        set(page, hasMorePath, next !== undefined);
      }
      break;
    }
    case 'link':
      headers = withHeader(headers, 'link', nextUrl && `<${nextUrl}>; rel="next"`);
      break;
    case 'next_url':
      if (inBody) {
        setNext(page, pagination.response.nextPath, nextUrl, pagination.end);
      }
      break;
    default:
      if (pagination.response.totalPath && inBody) {
        set(page, pagination.response.totalPath, collection.length);
      }
  }
  return { ...response, headers, body: page };
};

/**
 * Wraps a responder so paginated operations serve pages of a virtual collection: the pages
 * recorded for the request's non-paging values joined, or copies of the first item of the response
 * the responder would give. Fixtures are served as written. Pages are selected by the request's
 * cursor, offset or page number and page size, read from its query, body or headers; the next page
 * is signalled by a cursor, a `Link` header or a next-page URL in the body. Cursors are opaque
 * positions or recorded vendor cursors; others get 400, as a vendor would answer.
 */
export const withPagination = (
  operations: readonly ContractOperation[],
  {
    pagination = [],
    collectionSize,
    recordedExchanges = () => [],
    servedFrom = () => undefined,
  }: PaginationOptions & Partial<Pick<ResponseEngine, 'recordedExchanges' | 'servedFrom'>>,
  respond: Responder
): Responder => {
  const findOperations = createOperationIndex(operations);
  const paginated = new Map(
    pagination.flatMap((entry) =>
      findOperations(entry.operation).map(
        (operation) =>
          [
            operation,
            {
              pagination: entry.pagination,
              collections: readRecordedCollections(entry.pagination, recordedExchanges(operation)),
            },
          ] as const
      )
    )
  );
  return async (operation, request, context) => {
    const origin = servedFrom(operation, request);
    const response = await respond(operation, request, context);
    const entry = paginated.get(operation);
    if (
      !entry ||
      response.statusCode >= 300 ||
      origin === 'fixture' ||
      origin === 'runtime-fixture'
    ) {
      return response;
    }
    const { pagination: descriptor, collections } = entry;
    return paginate(
      {
        pagination: descriptor,
        collectionSize,
        recorded: selectCollection(collections, request),
      },
      request,
      response
    );
  };
};
