/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export type JsonObject = Record<string, unknown>;

export const isJsonObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Splits a JSON pointer (RFC 6901) such as `/components/schemas/Pet` into its tokens. */
export const toTokens = (pointer: string): string[] =>
  pointer === ''
    ? []
    : pointer
        .slice(1)
        .split('/')
        .map((token) => token.replace(/~1/g, '/').replace(/~0/g, '~'));

export const toPointer = (tokens: readonly string[]): string =>
  tokens.map((token) => `/${token.replace(/~/g, '~0').replace(/\//g, '~1')}`).join('');

/** The pointer of a local `$ref` such as `#/components/schemas/Pet`, URI-decoded. */
export const localRefToPointer = (ref: string): string | undefined =>
  ref.startsWith('#') ? decodeURIComponent(ref.slice(1)) : undefined;

// Own properties only: a vendor spec's `__proto__` or `constructor` key is data, never the
// object's prototype.
const ownValue = (node: JsonObject, token: string): unknown =>
  Object.hasOwn(node, token) ? node[token] : undefined;

const setOwnValue = (node: JsonObject, token: string, value: unknown): void => {
  Object.defineProperty(node, token, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
};

export const getAtTokens = (document: unknown, tokens: readonly string[]): unknown =>
  tokens.reduce<unknown>(
    (node, token) =>
      Array.isArray(node)
        ? node[Number(token)]
        : isJsonObject(node)
          ? ownValue(node, token)
          : undefined,
    document
  );

/**
 * Follows a chain of local `$ref`s to what it references: `undefined` when one dangles, and the
 * `$ref` that closes a loop when they loop. A non-local `$ref` is returned as is.
 */
export const resolveLocalRef = (document: unknown, value: unknown): unknown => {
  const seen = new Set<string>();
  let node = value;
  while (isJsonObject(node) && typeof node.$ref === 'string' && !seen.has(node.$ref)) {
    const pointer = localRefToPointer(node.$ref);
    if (pointer === undefined) {
      return node;
    }
    seen.add(node.$ref);
    node = getAtTokens(document, toTokens(pointer));
  }
  return node;
};

/** {@link resolveLocalRef}, or an empty object when the value doesn't resolve to one. */
export const resolveLocalObject = (document: unknown, value: unknown): JsonObject => {
  const resolved = resolveLocalRef(document, value);
  return isJsonObject(resolved) ? resolved : {};
};

/** Follows a Path Item's `$ref`s to the item they reference, whose fields the referrer's own override. */
export const resolvePathItem = (
  document: unknown,
  item: unknown,
  seen: readonly string[] = []
): unknown => {
  if (!isJsonObject(item) || typeof item.$ref !== 'string' || seen.includes(item.$ref)) {
    return item;
  }
  const { $ref: ref, ...own } = item;
  const pointer = localRefToPointer(ref);
  const referenced = pointer === undefined ? undefined : getAtTokens(document, toTokens(pointer));
  const resolved = resolvePathItem(document, referenced, [...seen, ref]);
  return isJsonObject(resolved) ? { ...resolved, ...own } : item;
};

/** Sets a value in an object tree, creating intermediate objects. */
export const setAtTokens = (document: JsonObject, tokens: readonly string[], value: unknown) => {
  let node = document;
  for (const token of tokens.slice(0, -1)) {
    const next = ownValue(node, token);
    const child: JsonObject = isJsonObject(next) ? next : {};
    setOwnValue(node, token, child);
    node = child;
  }
  setOwnValue(node, tokens[tokens.length - 1], value);
};

/** Calls `visit` with every `$ref` string in a tree, depth first. */
export const forEachRef = (value: unknown, visit: (ref: string) => void): void => {
  if (Array.isArray(value)) {
    value.forEach((item) => forEachRef(item, visit));
  } else if (isJsonObject(value)) {
    for (const [key, child] of Object.entries(value)) {
      if (key === '$ref' && typeof child === 'string') {
        visit(child);
      } else {
        forEachRef(child, visit);
      }
    }
  }
};
