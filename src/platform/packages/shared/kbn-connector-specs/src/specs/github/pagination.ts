/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosResponse } from 'axios';

/** The parts of a GitHub list response that paging reads. */
export type GithubListResponse<T> = Pick<AxiosResponse<T[]>, 'data' | 'headers'>;

const LINK_PATTERN = /<([^>]+)>;\s*rel="([^"]+)"/g;

/**
 * Reads one query parameter of one relation of a GitHub `Link` header, e.g. `page` of
 * `rel="last"`. Only the parameter is returned: the URL itself is never requested.
 */
export const paramOfLink = (link: unknown, rel: string, param: string): string | undefined => {
  if (typeof link !== 'string') {
    return undefined;
  }
  for (const [, url, name] of link.matchAll(LINK_PATTERN)) {
    if (name === rel) {
      try {
        return new URL(url, 'https://api.github.com').searchParams.get(param) ?? undefined;
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
};

export type CursorPage<K extends string, T> = Record<K, T[]> & {
  /** Pass as `after` to read the next page, or `null` on the last page. */
  nextCursor: string | null;
  hasMore: boolean;
};

/**
 * Wraps one page of a cursor-paged list under `key`. GitHub pages these with `before`/`after`
 * cursors held in the `Link` header; only the `after` cursor of `rel="next"` is read.
 */
export const toCursorPage = <K extends string, T>(
  { data, headers }: GithubListResponse<T>,
  key: K
): CursorPage<K, T> => {
  const nextCursor = paramOfLink(headers.link, 'next', 'after') || null;
  // TypeScript widens a computed key to `string`, so the object needs the cast to keep `K`.
  return { [key]: data, nextCursor, hasMore: nextCursor !== null } as CursorPage<K, T>;
};
