/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

// CrowdSec documents no maximum for any input, so the limits below are our own.
const MAX_QUERY_LENGTH = 2000;
const MAX_BATCH_IPS = 50;
const MAX_SEARCH_LIMIT = 100;
/** The page size of the example in CrowdSec's own client (pkg/cticlient/example/fire.go). */
const MAX_FIRE_LIMIT = 1000;

/** Minutes, hours or days, the three units that CrowdSec documents. */
const DURATION_PATTERN = /^\d{1,5}[mhd]$/;

const ipField = () => z.union([z.ipv4().max(15), z.ipv6().max(45)]);

const sinceField = () =>
  z.string().max(6).regex(DURATION_PATTERN, 'Use minutes, hours or days, for example 24h');

const pageField = () =>
  z
    .number()
    .int()
    .min(1)
    .default(1)
    .describe('Page to read, from nextPage of the previous call. Defaults to 1.');

export const GetIpReputationInputSchema = lazySchema(() =>
  z.strictObject({
    ip: ipField().describe('IPv4 or IPv6 address, for example 192.0.2.10. Not a CIDR range.'),
  })
);
export type GetIpReputationInput = z.infer<typeof GetIpReputationInputSchema>;

export const SearchCtiInputSchema = lazySchema(() =>
  z.strictObject({
    query: z
      .string()
      .min(1)
      .max(MAX_QUERY_LENGTH)
      .describe(
        'Lucene query on the fields of an address, for example reputation:malicious AND location.country:FR. Write AND, OR and NOT in uppercase.'
      ),
    since: sinceField().describe(
      'Only the addresses updated within this duration, for example 1h or 3d. Not a date.'
    ),
    page: pageField(),
    limit: z
      .number()
      .int()
      .min(1)
      .max(MAX_SEARCH_LIMIT)
      .default(10)
      .describe('Maximum number of addresses per page, 1 to 100. Defaults to 10.'),
  })
);
export type SearchCtiInput = z.infer<typeof SearchCtiInputSchema>;

export const GetFireListInputSchema = lazySchema(() =>
  z.strictObject({
    since: sinceField()
      .optional()
      .describe(
        'Only the entries updated within this duration, for example 24h or 3d. Not a date.'
      ),
    page: pageField(),
    limit: z
      .number()
      .int()
      .min(1)
      .max(MAX_FIRE_LIMIT)
      .default(50)
      .describe('Maximum number of addresses per page, 1 to 1000. Defaults to 50.'),
  })
);
export type GetFireListInput = z.infer<typeof GetFireListInputSchema>;

export const BatchLookupIpsInputSchema = lazySchema(() =>
  z.strictObject({
    ips: z
      .array(ipField())
      .min(1)
      .max(MAX_BATCH_IPS)
      .describe('1 to 50 IPv4 or IPv6 addresses. Not CIDR ranges.'),
  })
);
export type BatchLookupIpsInput = z.infer<typeof BatchLookupIpsInputSchema>;
