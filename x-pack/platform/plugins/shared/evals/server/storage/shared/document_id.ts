/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'node:crypto';

// `@kbn/data-streams` rejects any `_id` containing this separator.
const RESERVED_ID_SEPARATOR = '::';

/**
 * Escapes `%` and `:` so the part can no longer contribute a reserved separator.
 */
const encodeIdPart = (part: string): string => part.replace(/%/g, '%25').replace(/:/g, '%3A');

const toIdPart = (part: string | number): string => {
  const value = String(part);
  return value.includes(RESERVED_ID_SEPARATOR) ? encodeIdPart(value) : value;
};

/** Joins the parts of a deterministic document id, escaping any the data stream would reject. */
export const composeDocumentId = (parts: ReadonlyArray<string | number>): string =>
  parts.map(toIdPart).join('-');

/**
 * A fixed-length document id from its parts. Unlike `composeDocumentId`, parts containing any
 * separator can't collide, and long parts can't push the id past the 512-byte limit.
 */
export const hashDocumentId = (parts: ReadonlyArray<string | number>): string =>
  createHash('sha256').update(JSON.stringify(parts), 'utf8').digest('hex');
