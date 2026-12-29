/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

// ONYPHE documents no maximum for a query. This one is the maximum of the Shodan connector.
const MAX_QUERY_LENGTH = 2000;
/** ONYPHE gives no result past this one: the page is empty, with a total of 0 and no error. */
const MAX_RESULTS = 10_000;
/** The longest name in the DNS. */
const MAX_ASSET_LENGTH = 253;

export const SearchInputSchema = lazySchema(() =>
  z
    .strictObject({
      query: z
        .string()
        .trim()
        .min(1)
        .max(MAX_QUERY_LENGTH)
        .describe(
          'OQL query. Each term is field:value, for example category:ctiscan ip.dest:192.0.2.10. Put a value that contains a space in double quotes, and an IPv6 address too.'
        ),
      page: z
        .number()
        .int()
        .min(1)
        .default(1)
        .describe("Page to read, starting at 1. page x size can't exceed 10,000."),
      size: z
        .number()
        .int()
        .min(1)
        .max(MAX_RESULTS)
        .default(10)
        .describe(
          'Results per page, from 1 to 10,000. Defaults to 10, because one result can hold a raw response of up to 1 MB, and Kibana refuses a connector response over 1 MB by default.'
        ),
    })
    .refine(
      ({ page, size }) => page * size <= MAX_RESULTS,
      'page x size must not exceed 10,000: ONYPHE cannot page further. Narrow the query instead.'
    )
);
export type SearchInput = z.infer<typeof SearchInputSchema>;

export const GetSummaryInputSchema = lazySchema(() =>
  z.strictObject({
    type: z.enum(['ip', 'domain', 'hostname']).describe('Kind of asset that value is.'),
    value: z
      .string()
      .trim()
      .min(1)
      .max(MAX_ASSET_LENGTH)
      .refine((value) => value !== '.' && value !== '..', 'Must not be . or ..')
      .describe(
        'The IPv4 or IPv6 address, the domain, for example example.com, or the hostname, for example www.example.com.'
      ),
  })
);
export type GetSummaryInput = z.infer<typeof GetSummaryInputSchema>;

export const GetBestMatchInputSchema = lazySchema(() =>
  z.strictObject({
    category: z
      .enum(['threatlist', 'geoloc', 'inetnum', 'whois'])
      .describe(
        'threatlist: threat lists of the last 48 hours. geoloc: location. inetnum and whois: registration of the network.'
      ),
    ip: z
      .union([z.ipv4().max(15), z.ipv6().max(45)])
      .describe("IPv4 or IPv6 address. CIDR ranges aren't accepted."),
  })
);
export type GetBestMatchInput = z.infer<typeof GetBestMatchInputSchema>;

export const GetAccountInputSchema = lazySchema(() => z.strictObject({}));
