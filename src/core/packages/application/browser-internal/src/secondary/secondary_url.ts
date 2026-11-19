/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** Query param holding the secondary app's own query. */
export const SECONDARY_SEARCH_PARAM = '_s';

/** A URL split into the parts the history layer works with, relative to the HTTP base path. */
export interface UrlParts {
  pathname: string;
  search: string;
  hash: string;
}

export interface SplitUrl {
  primary: UrlParts;
  /** The secondary app's location, e.g. `/app/agent_builder/conversations/c1?foo=bar`. It has no hash. */
  secondary?: UrlParts;
}

export const getAppIdFromPath = (pathname: string): string | undefined =>
  pathname.match(/^\/app\/([^/?#]+)/)?.[1];

/**
 * Decodes the `_s` value with `application/x-www-form-urlencoded` rules, so it survives Kibana's
 * query re-serializers (`encodeUriQuery` writes spaces as `+`). The formatter never emits a literal `+`.
 */
const decodeSecondarySearch = (raw: string) => {
  const value = raw.replace(/\+/g, ' ');
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

/** Removes `_s` from `search`, leaving every other param byte-identical. */
const extractSecondarySearch = (search: string): { secondarySearch: string; rest: string } => {
  let secondarySearch = '';
  const rest = search
    .replace(/^\?/, '')
    .split('&')
    .filter((part) => {
      if (!part) return false;
      if (part.startsWith(`${SECONDARY_SEARCH_PARAM}=`)) {
        const raw = decodeSecondarySearch(part.slice(SECONDARY_SEARCH_PARAM.length + 1));
        secondarySearch = raw ? `?${raw}` : '';
        return false;
      }
      return true;
    });
  return { secondarySearch, rest: rest.length ? `?${rest.join('&')}` : '' };
};

/**
 * Splits `/app/{primary}{primaryPath}/app/{secondary}{secondaryPath}?{primaryQuery}&_s={secondaryQuery}#{primaryHash}`
 * at the first `/app/{id}` after the primary's own route where `{id}` can open in the secondary slot.
 */
export const parseSecondaryUrl = (
  { pathname, search, hash }: UrlParts,
  isSecondaryAppId: (appId: string) => boolean
): SplitUrl => {
  const segments = pathname.split('/');
  for (let i = 2; i < segments.length - 1; i++) {
    if (segments[i] === 'app' && isSecondaryAppId(segments[i + 1])) {
      const { secondarySearch, rest } = extractSecondarySearch(search);
      return {
        primary: { pathname: segments.slice(0, i).join('/') || '/', search: rest, hash },
        secondary: {
          pathname: `/${segments.slice(i).join('/')}`,
          search: secondarySearch,
          hash: '',
        },
      };
    }
  }
  return { primary: { pathname, search, hash } };
};

/**
 * Strips a secondary segment that `parseSecondaryUrl` left in the primary path: the first
 * `/app/{id}` after the primary's own route where `{id}` is an app, together with `_s`.
 * Returns `undefined` when there is nothing to strip.
 */
export const stripUnopenableSecondary = (
  { pathname, search, hash }: UrlParts,
  isAppId: (appId: string) => boolean
): UrlParts | undefined => {
  const segments = pathname.split('/');
  for (let i = 2; i < segments.length - 1; i++) {
    if (segments[i] === 'app' && isAppId(segments[i + 1])) {
      return {
        pathname: segments.slice(0, i).join('/') || '/',
        search: extractSecondarySearch(search).rest,
        hash,
      };
    }
  }
  return undefined;
};

/** Formats both apps into one URL. The same app in both slots collapses to the primary. */
export const formatSecondaryUrl = (primary: UrlParts, secondary?: UrlParts): UrlParts => {
  if (
    !secondary ||
    primary.pathname === '/' ||
    getAppIdFromPath(primary.pathname) === getAppIdFromPath(secondary.pathname)
  ) {
    return primary;
  }
  const secondaryQuery = secondary.search.replace(/^\?/, '');
  const search = secondaryQuery
    ? `${primary.search ? `${primary.search}&` : '?'}${SECONDARY_SEARCH_PARAM}=${encodeURIComponent(
        secondaryQuery
      )}`
    : primary.search;
  return { pathname: `${primary.pathname}${secondary.pathname}`, search, hash: primary.hash };
};
