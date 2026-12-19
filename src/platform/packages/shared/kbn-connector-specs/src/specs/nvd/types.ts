/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

const CVE_ID_PATTERN = /^CVE-\d{4}-\d{4,}$/;

const cveId = () =>
  z
    .string()
    .max(32)
    .regex(CVE_ID_PATTERN, 'Expected a CVE id such as CVE-2021-44228')
    .describe('CVE id, for example CVE-2021-44228.');

const freeText = (description: string) =>
  z.string().min(1).max(1000).optional().describe(description);

const dateTime = (description: string) =>
  z.iso.datetime({ offset: true }).max(40).optional().describe(description);

const flag = (description: string) => z.boolean().optional().describe(description);

const startIndex = () =>
  z
    .number()
    .int()
    .min(0)
    .max(10_000_000)
    .optional()
    .describe('0-based index of the first result. Use it to request the next page.');

const resultsPerPage = (max: number, defaultSize: number) =>
  z
    .number()
    .int()
    .min(1)
    .max(max)
    .default(defaultSize)
    .describe(
      `Page size, 1 to ${max}, default ${defaultSize}. A large page can exceed the Kibana response size limit.`
    );

export const GetCveInputSchema = lazySchema(() =>
  z.object({
    cveIds: z
      .array(cveId())
      .min(1)
      .max(10)
      .describe(
        'CVE ids to look up, 1 to 10, for example ["CVE-2021-44228"]. Each id is one NVD request; without an API key look up at most 5 at a time.'
      ),
  })
);
export type GetCveInput = z.infer<typeof GetCveInputSchema>;

export const SearchCvesInputSchema = lazySchema(() =>
  z.object({
    keywordSearch: freeText(
      'Words that must all appear in the CVE description, for example log4j.'
    ),
    keywordExactMatch: flag('Match keywordSearch as an exact phrase. Needs keywordSearch.'),
    cpeName: freeText(
      'Full CPE 2.3 product name from searchProducts, for example cpe:2.3:a:apache:log4j:2.14.1:*:*:*:*:*:*:*.'
    ),
    isVulnerable: flag('Keep only CVEs where the cpeName product is vulnerable. Needs cpeName.'),
    virtualMatchString: freeText(
      'Partial CPE 2.3 string that matches many product versions, for example cpe:2.3:a:apache:log4j.'
    ),
    cvssV3Severity: z
      .enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'])
      .optional()
      .describe('CVSS v3 severity.'),
    cvssV4Severity: z
      .enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'])
      .optional()
      .describe('CVSS v4.0 severity.'),
    pubStartDate: dateTime(
      'Start of the published window, ISO 8601, for example 2024-01-01T00:00:00.000Z. Use with pubEndDate; the window spans at most 120 days.'
    ),
    pubEndDate: dateTime('End of the published window, ISO 8601. Use with pubStartDate.'),
    lastModStartDate: dateTime(
      'Start of the last-modified window, ISO 8601. Use with lastModEndDate; the window spans at most 120 days.'
    ),
    lastModEndDate: dateTime(
      'End of the last-modified window, ISO 8601. Use with lastModStartDate.'
    ),
    hasKev: flag('Keep only CVEs in the CISA Known Exploited Vulnerabilities (KEV) catalog.'),
    noRejected: flag(
      'Leave out CVEs that were rejected (vulnStatus Rejected). By default rejected CVEs are included.'
    ),
    resultsPerPage: resultsPerPage(2000, 3),
    startIndex: startIndex(),
  })
);
export type SearchCvesInput = z.infer<typeof SearchCvesInputSchema>;

export const GetCveHistoryInputSchema = lazySchema(() =>
  z.object({
    cveId: cveId().optional(),
    changeStartDate: dateTime(
      'Start of the change window, ISO 8601. Use with changeEndDate; the window spans at most 120 days.'
    ),
    changeEndDate: dateTime('End of the change window, ISO 8601. Use with changeStartDate.'),
    eventName: z
      .enum([
        'CVE Received',
        'Initial Analysis',
        'Reanalysis',
        'CVE Modified',
        'Modified Analysis',
        'CVE Translated',
        'Vendor Comment',
        'CVE Source Update',
        'CPE Deprecation Remap',
        'CWE Remap',
        'Reference Tag Update',
        'CVE Rejected',
        'CVE Unrejected',
        'CVE CISA KEV Update',
        'Data Remediation',
        'CVE Status Change',
      ])
      .optional()
      .describe(
        'Keep only change events of this type, for example CVE Modified. One type per call.'
      ),
    resultsPerPage: resultsPerPage(5000, 20),
    startIndex: startIndex(),
  })
);
export type GetCveHistoryInput = z.infer<typeof GetCveHistoryInputSchema>;

export const SearchProductsInputSchema = lazySchema(() =>
  z.object({
    keywordSearch: freeText('Words that must appear in the product title, for example log4j.'),
    keywordExactMatch: flag('Match keywordSearch as an exact phrase. Needs keywordSearch.'),
    cpeMatchString: freeText('Partial CPE 2.3 string, for example cpe:2.3:a:apache:log4j.'),
    resultsPerPage: resultsPerPage(10000, 50),
    startIndex: startIndex(),
  })
);
export type SearchProductsInput = z.infer<typeof SearchProductsInputSchema>;

/** The parts of an NVD CVE API response the connector reads; the rest is returned unchanged. */
export interface CveApiResponse {
  totalResults: number;
  vulnerabilities: Array<{ cve: { id: string } }>;
}
