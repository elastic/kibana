/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { MAX_LIST_ENTRIES, MAX_LOOKUP_URLS, MAX_URL_LENGTH } from './constants';

const entryField = () => z.string().trim().min(1).max(MAX_URL_LENGTH);

const entriesField = (description: string) =>
  z.array(entryField()).min(1).max(MAX_LIST_ENTRIES).describe(description);

const customCategoryIdField = () =>
  z
    .string()
    .trim()
    .max(10)
    .regex(
      /^CUSTOM_(?:[0-9]{2}|1[0-9]{2}|2[0-4][0-9]|25[0-6])$/,
      'Use the id of a custom category, CUSTOM_00 to CUSTOM_256'
    )
    .describe('Id of a custom URL category, CUSTOM_00 to CUSTOM_256, from listUrlCategories.');

export const UrlsInputSchema = lazySchema(() =>
  z.strictObject({
    urls: entriesField(
      'URLs or domains, for example www.example.com or example.com/path. At most 1,024 characters each.'
    ),
  })
);
export type UrlsInput = z.infer<typeof UrlsInputSchema>;

export const IpsInputSchema = lazySchema(() =>
  z.strictObject({
    ips: entriesField(
      'IP addresses or domains, for example 203.0.113.10. Passed to ZIA as entered; ZIA rejects forms it does not accept.'
    ),
  })
);
export type IpsInput = z.infer<typeof IpsInputSchema>;

export const LookupInputSchema = lazySchema(() =>
  z.strictObject({
    urls: z
      .array(entryField())
      .min(1)
      .max(MAX_LOOKUP_URLS)
      .describe(
        'URLs, domains or IP addresses to classify, for example ["example.com"]. At most 100, each at most 1,024 characters.'
      ),
  })
);
export type LookupInput = z.infer<typeof LookupInputSchema>;

export const SandboxReportInputSchema = lazySchema(() =>
  z.strictObject({
    md5Hash: z
      .string()
      .trim()
      .max(32)
      .regex(/^[A-Fa-f0-9]{32}$/, 'Use an MD5 hash: 32 hexadecimal characters')
      .describe('MD5 hash of the file, 32 hexadecimal characters.'),
    details: z
      .enum(['summary', 'full'])
      .optional()
      .describe('Report type: summary (status, category, score and file properties) or full.'),
  })
);
export type SandboxReportInput = z.infer<typeof SandboxReportInputSchema>;

export const ListCategoriesInputSchema = lazySchema(() =>
  z.strictObject({
    customOnly: z
      .boolean()
      .default(true)
      .describe(
        'true (the default) lists only the custom categories. false lists every category, predefined ones included; that list is large.'
      ),
    includeOnlyUrlKeywordCounts: z
      .boolean()
      .optional()
      .describe(
        'true returns the number of URLs and keywords of each category instead of the lists.'
      ),
  })
);
export type ListCategoriesInput = z.infer<typeof ListCategoriesInputSchema>;

export const CategoryIdInputSchema = lazySchema(() =>
  z.strictObject({
    categoryId: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[A-Z0-9_]+$/, 'Use a category id such as OTHER_ADULT_MATERIAL or CUSTOM_01')
      .describe(
        'Category id: a predefined name such as OTHER_ADULT_MATERIAL or a custom id such as CUSTOM_01.'
      ),
  })
);
export type CategoryIdInput = z.infer<typeof CategoryIdInputSchema>;

export const CategoryUrlsInputSchema = lazySchema(() =>
  z.strictObject({
    categoryId: customCategoryIdField(),
    configuredName: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .describe(
        'Name of the custom category as shown in ZIA (configuredName from listUrlCategories).'
      ),
    urls: entriesField(
      'URLs or domains, for example www.example.com. At most 1,024 characters each.'
    ),
  })
);
export type CategoryUrlsInput = z.infer<typeof CategoryUrlsInputSchema>;

export const NoInputSchema = lazySchema(() => z.strictObject({}));
