/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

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
