/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expandDottedObject } from './expand_dotted';

const UNSAFE_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);
const SEGMENT_CACHE_MAX_SIZE = 5000;
// Field names come from ingested documents. A longer key is kept as it is, which bounds the cache
// and the nesting depth.
const MAX_EXPANDED_KEY_LENGTH = 256;
const segmentCache = new Map<string, string[] | null>();

const hasOwn = (record: Record<string, unknown>, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(record, key);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

// Returns `null` when a segment names an object prototype property.
const getSegments = (key: string): string[] | null => {
  const cached = segmentCache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const segments = key.split('.');
  const result = segments.some((segment) => UNSAFE_SEGMENTS.has(segment)) ? null : segments;
  if (segmentCache.size >= SEGMENT_CACHE_MAX_SIZE) {
    segmentCache.clear();
  }
  segmentCache.set(key, result);
  return result;
};

const needsExpansion = (source: Record<string, unknown>): boolean =>
  Object.keys(source).some((key) => key.includes('.'));

const expandWithHelper = (source: Record<string, unknown>): Record<string, unknown> => {
  const longKeys = Object.keys(source).filter((key) => key.length > MAX_EXPANDED_KEY_LENGTH);
  if (longKeys.length === 0) {
    return expandDottedObject(source) as Record<string, unknown>;
  }
  const expanded = expandDottedObject(
    Object.fromEntries(
      Object.entries(source).filter(([key]) => key.length <= MAX_EXPANDED_KEY_LENGTH)
    )
  ) as Record<string, unknown>;
  for (const key of longKeys) {
    expanded[key] = source[key];
  }
  return expanded;
};

// Objects in `owned` were created here. Any other object belongs to the source and is copied before
// it is written to. Returns `null` when the path runs through a value that is not a plain object.
const descend = (
  current: Record<string, unknown>,
  segment: string,
  owned: Set<unknown>
): Record<string, unknown> | null => {
  const existing = hasOwn(current, segment) ? current[segment] : {};
  if (!isPlainObject(existing)) {
    return null;
  }
  if (owned.has(existing)) {
    return existing;
  }
  const next = { ...existing };
  owned.add(next);
  current[segment] = next;
  return next;
};

// Returns `false` for a key it cannot place the way `expandDottedObject` would: a bracket key, an
// unsafe segment, or a leaf that another key already wrote.
const placeKey = (
  result: Record<string, unknown>,
  owned: Set<unknown>,
  key: string,
  value: unknown
): boolean => {
  if (key.length > MAX_EXPANDED_KEY_LENGTH) {
    result[key] = value;
    return true;
  }
  const segments = key.includes('[') || key.includes(']') ? null : getSegments(key);
  if (segments === null) {
    return false;
  }
  let current: Record<string, unknown> | null = result;
  const lastIndex = segments.length - 1;
  for (let i = 0; i < lastIndex && current !== null; i++) {
    current = descend(current, segments[i], owned);
  }
  if (current === null || hasOwn(current, segments[lastIndex])) {
    return false;
  }
  current[segments[lastIndex]] = value;
  return true;
};

/**
 * Expands the dotted top-level keys of a `_source` into nested objects, the way `expandDottedObject`
 * does, for a page of up to thousands of hits. A `_source` with no dotted key is returned as it is.
 * Otherwise the keys are placed in a single pass, and a key that can't be placed exactly as the
 * helper would place it sends the whole document to `expandDottedObject`. The input is not changed.
 */
export const expandFlatSource = (source: Record<string, unknown>): Record<string, unknown> => {
  if (!needsExpansion(source)) {
    return source;
  }
  const result: Record<string, unknown> = {};
  const owned = new Set<unknown>();
  const placedAll = Object.keys(source).every((key) => placeKey(result, owned, key, source[key]));
  return placedAll ? result : expandWithHelper(source);
};
