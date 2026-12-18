/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { UIAM_ERROR_CODES } from '@kbn/core-security-server';

const KNOWN_UIAM_ERROR_CODES: readonly string[] = Object.values(UIAM_ERROR_CODES);

/** Matches the `[0x28D520/AUTHENTICATION.API_KEY]` marker UIAM puts in its error messages. */
const UIAM_ERROR_MARKER_PATTERN = /\[(0x[0-9A-F]+)\/[A-Z_.]+\]/;

/** Whether the value is one of the UIAM error codes Kibana knows, e.g. `0x28D520`. */
export function isUiamErrorCode(value: unknown): value is string {
  return typeof value === 'string' && KNOWN_UIAM_ERROR_CODES.includes(value);
}

/** Returns the known UIAM error code found in an error message, if any. */
export function getUiamErrorCode(message: string): string | undefined {
  const code = message.match(UIAM_ERROR_MARKER_PATTERN)?.[1];
  return isUiamErrorCode(code) ? code : undefined;
}
