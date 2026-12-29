/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { defineEndpoints, serverUrl } from '../../endpoints/resolve_endpoints';
import endpointsJson from './endpoints.json';

const ENDPOINTS = defineEndpoints(endpointsJson);
export const FEED_URL = serverUrl(ENDPOINTS, 'feed');

// The feed is one JSON file of about 1.9 MB that grows with the catalog, above the default
// 1 MB Actions response limit. Every action reads this one file, so it gets its own cap.
export const FEED_MAX_BYTES = 10 * 1024 * 1024;

export const DEFAULT_LIMIT = 25;
// The 30 newest entries are about 48 KB, which keeps an agent tool result below about 20,000 tokens.
export const MAX_LIMIT = 30;
export const MAX_OFFSET = 10000;
// CVE-, four year digits, a dash and at most 19 sequence digits.
const CVE_ID_MAX_LENGTH = 28;
const NAME_MAX_LENGTH = 256;

const limitSchema = () =>
  z
    .number()
    .int()
    .min(1)
    .max(MAX_LIMIT)
    .default(DEFAULT_LIMIT)
    .describe(`Most entries to return, 1 to ${MAX_LIMIT}. Defaults to ${DEFAULT_LIMIT}.`);

const offsetSchema = () =>
  z
    .number()
    .int()
    .min(0)
    .max(MAX_OFFSET)
    .default(0)
    .describe(
      `Number of matching entries to skip, for paging, 0 to ${MAX_OFFSET}. Defaults to 0. When truncated is true, call again with offset raised by limit, for example offset 30 after a page of limit 30.`
    );

export const GetCatalogInputSchema = lazySchema(() => z.object({}));

export const CheckCveInputSchema = lazySchema(() =>
  z.object({
    cveId: z
      .string()
      .trim()
      .toUpperCase()
      .max(CVE_ID_MAX_LENGTH)
      .regex(/^CVE-[0-9]{4}-[0-9]{4,19}$/, 'cveId must be a CVE ID such as CVE-2021-44228')
      .describe('CVE ID to check, for example CVE-2021-44228. Case-insensitive.'),
  })
);

export const QueryByVendorProductInputSchema = lazySchema(() =>
  z
    .object({
      vendor: z
        .string()
        .trim()
        .min(1)
        .max(NAME_MAX_LENGTH)
        .optional()
        .describe('Vendor or project name, or part of it, for example Microsoft or Cisco.'),
      product: z
        .string()
        .trim()
        .min(1)
        .max(NAME_MAX_LENGTH)
        .optional()
        .describe('Product name, or part of it, for example Exchange Server or FortiOS.'),
      limit: limitSchema(),
      offset: offsetSchema(),
    })
    .refine((input) => input.vendor !== undefined || input.product !== undefined, {
      message: 'queryByVendorProduct needs vendor, product, or both',
    })
);

export const QueryByDateAddedInputSchema = lazySchema(() =>
  z
    .object({
      startDate: z.iso
        .date()
        .max(10)
        .describe('First day of the range, YYYY-MM-DD, included. For example 2026-12-01.'),
      endDate: z.iso
        .date()
        .max(10)
        .optional()
        .describe(
          'Last day of the range, YYYY-MM-DD, included. Defaults to today in UTC, or to startDate when that is later.'
        ),
      limit: limitSchema(),
      offset: offsetSchema(),
    })
    .refine((input) => input.endDate === undefined || input.startDate <= input.endDate, {
      message: 'queryByDateAdded: startDate must not be after endDate',
      path: ['startDate'],
    })
);

export type CheckCveInput = z.infer<typeof CheckCveInputSchema>;
export type QueryByVendorProductInput = z.infer<typeof QueryByVendorProductInputSchema>;
export type QueryByDateAddedInput = z.infer<typeof QueryByDateAddedInputSchema>;

export interface KevEntry {
  cveID: string;
  vendorProject: string;
  product: string;
  vulnerabilityName: string;
  dateAdded: string;
  shortDescription: string;
  requiredAction: string;
  dueDate: string;
  knownRansomwareCampaignUse?: string;
  forensicTriage?: string;
  notes?: string;
  cwes?: string[];
}

export interface KevCatalog {
  title?: string;
  catalogVersion: string;
  dateReleased: string;
  count: number;
  vulnerabilities: KevEntry[];
}
