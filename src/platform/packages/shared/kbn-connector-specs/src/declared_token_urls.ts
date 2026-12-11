/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AuthTypeDefinition, ConnectorSpec } from './connector_spec';
import * as allAuthTypes from './all_auth_types';

const isAuthTypeDefinition = (value: unknown): value is AuthTypeDefinition =>
  typeof (value as { id?: unknown })?.id === 'string';

const AUTH_TYPES_BY_ID: ReadonlyMap<string, AuthTypeDefinition> = new Map(
  Object.values(allAuthTypes)
    .filter(isAuthTypeDefinition)
    .map((authType) => [authType.id, authType])
);

/**
 * The fixed token URLs each of a connector's auth types declares and requests through the
 * connector's client (`sentThroughClient`), keyed by auth type id. They come from the auth type
 * and the spec's auth defaults, never from what a user enters.
 */
export const getDeclaredTokenUrls = (
  auth: ConnectorSpec['auth']
): Readonly<Record<string, readonly string[]>> =>
  Object.fromEntries(
    (auth?.types ?? []).flatMap((entry) => {
      const { type, defaults } = typeof entry === 'string' ? { type: entry, defaults: {} } : entry;
      const tokenRequests = AUTH_TYPES_BY_ID.get(type)?.tokenRequests?.(defaults);
      const { tokenUrl, sentThroughClient } = tokenRequests ?? {};
      return tokenUrl && sentThroughClient ? [[type, [tokenUrl]]] : [];
    })
  );

// `URL` percent-encodes the braces of a `{name}` path segment.
const PLACEHOLDER_SEGMENT = /^%7B[^/%]+%7D$/i;

const parseUrl = (url: string): URL | undefined => {
  try {
    return new URL(url);
  } catch {
    return undefined;
  }
};

const pathSegments = (url: URL): string[] => url.pathname.split('/');

const matchesTokenUrl = (pattern: string, url: URL): boolean => {
  const parsedPattern = parseUrl(pattern);
  // `{name}` stands for a path segment only; a pattern whose host isn't fixed matches nothing.
  if (!parsedPattern || /[{}]|%7b|%7d/i.test(parsedPattern.host)) {
    return false;
  }
  if (parsedPattern.protocol !== url.protocol || parsedPattern.host !== url.host) {
    return false;
  }
  const expected = pathSegments(parsedPattern);
  const actual = pathSegments(url);
  return (
    expected.length === actual.length &&
    expected.every((segment, index) =>
      PLACEHOLDER_SEGMENT.test(segment) ? actual[index] !== '' : segment === actual[index]
    )
  );
};

/**
 * Whether `url` is one of the declared token URLs: same scheme, host and path, where `{name}`
 * matches any one path segment. The query string is not compared.
 */
export const isDeclaredTokenUrl = (tokenUrls: readonly string[], url: string): boolean => {
  const parsedUrl = parseUrl(url);
  return (
    parsedUrl !== undefined && tokenUrls.some((pattern) => matchesTokenUrl(pattern, parsedUrl))
  );
};
