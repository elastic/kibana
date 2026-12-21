/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { z, lazySchema } from '@kbn/zod/v4';
import { MAX_FILTER_ENDPOINTS, PAGE_SIZE, SHA256_PATTERN } from './constants';

const ACTION_ID_PATTERN = /^[1-9][0-9]{0,15}$/;

// ---------------------------------------------------------------------------
// Shared fields
// ---------------------------------------------------------------------------

export const EndpointIdSchema = lazySchema(() =>
  z
    .string()
    .trim()
    .min(1)
    .max(128)
    .describe('Cortex XDR endpoint (agent) id, as returned in endpoint_id by getEndpoints')
);

export const filterEndpointIds = () =>
  z
    .array(EndpointIdSchema)
    .max(MAX_FILTER_ENDPOINTS)
    .optional()
    .describe(`Only these endpoint (agent) ids, up to ${MAX_FILTER_ENDPOINTS}`);

export const Sha256Schema = lazySchema(() =>
  z
    .string()
    .max(64)
    .regex(SHA256_PATTERN, 'Enter a SHA256 hash: 64 hexadecimal characters')
    .describe('SHA256 hash of the file, 64 hexadecimal characters')
);

export const epochMs = (what: string) =>
  z.number().int().min(0).optional().describe(`${what} (epoch milliseconds, e.g. 1735689600000)`);

export const searchFrom = () =>
  z
    .number()
    .int()
    .min(0)
    .default(0)
    .describe(
      'Zero-based offset of the first row to return. To continue a previous call, pass its nextSearchFrom. Defaults to 0.'
    );

export const maxResults = () =>
  z
    .number()
    .int()
    .min(1)
    .max(PAGE_SIZE)
    .default(PAGE_SIZE)
    .describe(
      `How many rows to return in this call (1-${PAGE_SIZE}, default ${PAGE_SIZE}). To read more, call again with searchFrom set to nextSearchFrom.`
    );

// ---------------------------------------------------------------------------
// Response actions
// ---------------------------------------------------------------------------

/** Explicit endpoint ids of a response action: never empty, so no call targets every endpoint. */
export const requiredEndpointIds = (max: number) =>
  z
    .array(EndpointIdSchema)
    .min(1)
    .max(max)
    .describe(`Endpoint (agent) ids from getEndpoints, 1 to ${max}`);

/** Optional case id of the response actions that take it as a string of digits. */
export const IncidentIdSchema = lazySchema(() =>
  z
    .string()
    .max(32)
    .regex(/^[0-9]{1,32}$/, 'Enter a numeric case id')
    .optional()
    .describe("Optional case id (digits); the action then appears on the case's timeline")
);

/** Case id of the APIs that type it as an integer. */
export const CaseIdNumberSchema = lazySchema(() =>
  z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).describe('Case id, from getCases')
);

/**
 * Action id returned by a response action. Kept as a string of up to 16 digits; a number is
 * accepted and converted with String(), so an id is never rounded.
 */
export const ActionIdSchema = lazySchema(() =>
  z
    .union([
      z.string().max(16).regex(ACTION_ID_PATTERN, 'Enter a numeric action id of up to 16 digits'),
      z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    ])
    .describe('Action id (reply.action_id) returned by a response action, e.g. "1234"')
);
