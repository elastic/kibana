/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { get } from 'lodash';
import type { ContractRequest } from '../contract/types';
import { EMULATOR_PAGE_PARAM } from '../contract/read_parameters';
import { isRecord } from '../schema/schema_walk';
import type {
  CursorRequest,
  Located,
  NextUrlRequest,
  PaginationDescriptor,
  PaginationParameterLocation,
} from './pagination_descriptor';

export type RequestParameters = Pick<ContractRequest, 'query' | 'headers' | 'body'>;

const DEFAULT_PAGE_SIZE = 10;
const CURSOR_PREFIX = 'contract-emulator:';
// A numeric cursor field needs a numeric cursor: the emulator's own start here, above likely IDs
// and within int32.
export const NUMERIC_CURSOR_BASE = 2_000_000_000;
// Opaque next-page URLs carry the emulator's own cursor.
const OPAQUE_REQUEST: CursorRequest = { cursorParam: EMULATOR_PAGE_PARAM };

export const encodeCursor = (position: number): string =>
  Buffer.from(`${CURSOR_PREFIX}${position}`).toString('base64url');

export const decodeCursor = (cursor: string): number | undefined => {
  const decoded = Buffer.from(cursor, 'base64url').toString();
  const position = Number(decoded.slice(CURSOR_PREFIX.length));
  return decoded.startsWith(CURSOR_PREFIX) && Number.isInteger(position) && position >= 0
    ? position
    : undefined;
};

const decodeNumericCursor = (cursor: string): number | undefined =>
  /^\d+$/.test(cursor) && Number(cursor) >= NUMERIC_CURSOR_BASE
    ? Number(cursor) - NUMERIC_CURSOR_BASE
    : undefined;

// A last-item cursor is a number where the item before its position holds one, else a string.
export const decodeLastItemCursor = (
  cursor: string,
  { collection, path }: { collection: readonly unknown[]; path: string }
): number | undefined => {
  const numeric = decodeNumericCursor(cursor);
  const position = numeric ?? decodeCursor(cursor);
  if (position === undefined) {
    return undefined;
  }
  const holdsNumber = typeof get(collection[position - 1], path) === 'number';
  return holdsNumber === (numeric !== undefined) ? position : undefined;
};

// Cursors are compared as strings, whether the vendor sends them as strings or numbers.
export const asCursor = (value: unknown): unknown =>
  typeof value === 'number' ? String(value) : value;

// A value an item holds, as a request carries it: an array's elements joined with commas.
export const toCursor = (held: unknown): unknown =>
  Array.isArray(held) ? held.join(',') : asCursor(held);

export const readParameter = (
  { query, headers, body }: RequestParameters,
  location: PaginationParameterLocation,
  name: string
): unknown => {
  if (location === 'body') {
    return isRecord(body) ? get(body, name) : undefined;
  }
  return location === 'header' ? headers[name.toLowerCase()] : query[name];
};

const toInteger = (value: unknown): number | undefined => {
  const number =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value !== ''
        ? Number(value)
        : NaN;
  return Number.isInteger(number) ? number : undefined;
};

export const requestOf = (pagination: PaginationDescriptor): NextUrlRequest & Located =>
  pagination.request ?? OPAQUE_REQUEST;

// Next-page URLs carry their parameters in the query.
export const parameterLocation = (pagination: PaginationDescriptor): PaginationParameterLocation =>
  pagination.style === 'link' || pagination.style === 'next_url'
    ? 'query'
    : (requestOf(pagination).in ?? 'query');

export const readPageSize = (
  pagination: PaginationDescriptor,
  read: (name: string) => unknown
): number => {
  const { sizeParam } = requestOf(pagination);
  return (
    (sizeParam === undefined ? undefined : toInteger(read(sizeParam))) ??
    pagination.defaultSize ??
    DEFAULT_PAGE_SIZE
  );
};

// The position of the first item the request asks for; undefined for a cursor that neither the
// emulator issued nor a recording contains.
export const readStart = (
  request: NextUrlRequest,
  read: (name: string) => unknown,
  size: number,
  {
    recordedPositions,
    decode = decodeCursor,
  }: {
    recordedPositions?: ReadonlyMap<string, number>;
    decode?: (cursor: string) => number | undefined;
  } = {}
): number | undefined => {
  if ('cursorParam' in request) {
    const cursor = asCursor(read(request.cursorParam));
    if (cursor === undefined || cursor === '') {
      return 0;
    }
    return typeof cursor === 'string'
      ? (recordedPositions?.get(cursor) ?? decode(cursor))
      : undefined;
  }
  if ('offsetParam' in request) {
    return Math.max(0, toInteger(read(request.offsetParam)) ?? 0);
  }
  const firstPage = request.firstPage ?? 1;
  return Math.max(0, ((toInteger(read(request.pageParam)) ?? firstPage) - firstPage) * size);
};

// The request's URL with its page parameter set to ask for the page starting at `start`.
export const toNextUrl = (
  { url }: ContractRequest,
  request: NextUrlRequest,
  { start, size, cursor }: { start: number; size: number; cursor: string }
): string => {
  const next = new URL(url);
  if ('cursorParam' in request) {
    next.searchParams.set(request.cursorParam, cursor);
  } else if ('offsetParam' in request) {
    next.searchParams.set(request.offsetParam, String(start));
  } else {
    next.searchParams.set(request.pageParam, String(start / size + (request.firstPage ?? 1)));
  }
  return next.toString();
};

export const getItems = (body: unknown, itemsPath: string): unknown =>
  itemsPath === '' ? body : isRecord(body) ? get(body, itemsPath) : undefined;
