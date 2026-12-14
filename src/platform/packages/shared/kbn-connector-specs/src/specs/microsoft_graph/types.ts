/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { MAX_JSON_BODY_BYTES } from '../microsoft_entra_id/constants';
import { isCredentialPath } from '../microsoft_entra_id/graph_client';
import {
  hasCredentialKey,
  jsonByteLength,
  RequestInputSchema as EntraRequestSchema,
} from '../microsoft_entra_id/types';

const allowedHeaders = new Set([
  'accept',
  'consistencylevel',
  'content-type',
  'if-match',
  'if-none-match',
  'prefer',
]);

const containsCredentials = (body: unknown): boolean => {
  if (typeof body !== 'string') return hasCredentialKey(body);
  try {
    return hasCredentialKey(JSON.parse(body));
  } catch {
    return false;
  }
};

export const RequestInputSchema = lazySchema(() =>
  z
    .object({
      apiVersion: z
        .enum(['v1.0', 'beta'])
        .default('v1.0')
        .describe('Graph API version. Defaults to v1.0. Use beta only for preview features.'),
      method: EntraRequestSchema.shape.method
        .default('GET')
        .describe('GET (default), POST, PUT, PATCH, or DELETE.'),
      path: EntraRequestSchema.shape.path
        .refine((path) => !isCredentialPath(path), {
          message: 'Credential operations and batch requests are not allowed in workflow history.',
        })
        .describe(
          'Graph path starting with /, without a host, version or query, for example /users.'
        ),
      query: EntraRequestSchema.shape.query,
      headers: z
        .record(
          z
            .string()
            .max(32)
            .refine((name) => allowedHeaders.has(name.toLowerCase()), 'Unsupported Graph header'),
          z
            .string()
            .max(4096)
            .regex(/^[^\r\n]*$/)
        )
        .refine((headers) => Object.keys(headers).length <= allowedHeaders.size, 'Too many headers')
        .optional()
        .describe(
          'Optional Graph headers: Accept, ConsistencyLevel (for example eventual), Content-Type, If-Match, If-None-Match and Prefer.'
        ),
      body: z
        .unknown()
        .refine((body) => {
          const bytes =
            typeof body === 'string' ? new TextEncoder().encode(body).length : jsonByteLength(body);
          return bytes <= MAX_JSON_BODY_BYTES;
        }, 'The body must not exceed 256 KiB.')
        .refine(
          (body) => !containsCredentials(body),
          'Do not include credentials in workflow history.'
        )
        .optional()
        .describe(
          'Optional JSON value or plain text for POST, PUT or PATCH, up to 256 KiB. Strings are sent unchanged.'
        ),
    })
    .refine(({ body, method }) => body === undefined || ['POST', 'PUT', 'PATCH'].includes(method), {
      path: ['body'],
      message: 'Only POST, PUT and PATCH accept a body.',
    })
);

export type RequestInput = z.infer<typeof RequestInputSchema>;
