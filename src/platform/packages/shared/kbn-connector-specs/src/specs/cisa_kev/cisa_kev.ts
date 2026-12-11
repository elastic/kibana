/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import type {
  CheckCveInput,
  KevCatalog,
  KevEntry,
  QueryByDateAddedInput,
  QueryByVendorProductInput,
} from './types';
import {
  CheckCveInputSchema,
  FEED_MAX_BYTES,
  FEED_URL,
  GetCatalogInputSchema,
  QueryByDateAddedInputSchema,
  QueryByVendorProductInputSchema,
} from './types';

const isCatalog = (data: unknown): data is KevCatalog =>
  typeof data === 'object' &&
  data !== null &&
  Array.isArray((data as { vulnerabilities?: unknown }).vulnerabilities);

// Every action reads the whole feed once: CISA publishes no per-CVE or filtered route.
const fetchCatalog = async (ctx: ActionContext, action: string): Promise<KevCatalog> => {
  const { data } = await ctx.client.get<unknown>(FEED_URL, { maxContentLength: FEED_MAX_BYTES });
  if (!isCatalog(data)) {
    throw new Error(`${action} failed: the CISA feed did not return the KEV catalog`);
  }
  return data;
};

// CISA's schema requires no entry field: a missing value reads as empty text, so it never
// matches a filter and sorts in a fixed place instead of throwing.
const text = (value: string | undefined): string => (typeof value === 'string' ? value : '');

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

// Newest first, then by CVE ID; the feed itself is not sorted.
const newestFirst = (a: KevEntry, b: KevEntry): number =>
  compareText(text(b.dateAdded), text(a.dateAdded)) || compareText(text(a.cveID), text(b.cveID));

const toPage = (catalog: KevCatalog, matches: KevEntry[], offset: number, limit: number) => {
  const entries = [...matches].sort(newestFirst).slice(offset, offset + limit);
  return {
    catalogVersion: catalog.catalogVersion,
    dateReleased: catalog.dateReleased,
    count: matches.length,
    truncated: offset + entries.length < matches.length,
    entries,
  };
};

const todayUtc = (): string => new Date().toISOString().slice(0, 10);

export const CisaKev: ConnectorSpec = {
  metadata: {
    id: '.cisa_kev',
    displayName: 'CISA KEV',
    description: i18n.translate('connectorSpecs.cisaKev.metadata.description', {
      defaultMessage:
        'Check CVEs against the CISA Known Exploited Vulnerabilities catalog and list entries by vendor, product, or date added.',
    }),
    minimumLicense: 'gold',
    isTechnicalPreview: true,
    supportedFeatureIds: ['agentBuilder', 'workflows'],
  },

  auth: { types: ['none'] },

  actions: {
    getCatalog: {
      isTool: false,
      scope: 'read',
      description:
        'Return the whole current CISA KEV catalog unchanged: catalogVersion, dateReleased, count and every vulnerability entry. ' +
        'The result is large (about 1,800 entries, about 1.9 MB) and grows; use checkCve, queryByVendorProduct or queryByDateAdded for a bounded answer.',
      input: GetCatalogInputSchema,
      handler: async (ctx) => fetchCatalog(ctx, 'getCatalog'),
    },

    checkCve: {
      isTool: true,
      scope: 'read',
      description:
        'Check whether one CVE ID (for example CVE-2021-44228) is in the CISA Known Exploited Vulnerabilities catalog. ' +
        'Returns inCatalog true with the catalog entry (vendorProject, product, vulnerabilityName, dateAdded, shortDescription, requiredAction, dueDate, knownRansomwareCampaignUse, forensicTriage, notes, cwes), ' +
        'or inCatalog false and entry null when the CVE is not listed. ' +
        'Use it to raise the priority of a vulnerability that is known to be exploited.',
      input: CheckCveInputSchema,
      handler: async (ctx, input: CheckCveInput) => {
        const catalog = await fetchCatalog(ctx, 'checkCve');
        const entry = catalog.vulnerabilities.find(({ cveID }) => cveID === input.cveId) ?? null;
        return {
          inCatalog: entry !== null,
          catalogVersion: catalog.catalogVersion,
          dateReleased: catalog.dateReleased,
          entry,
        };
      },
    },

    queryByVendorProduct: {
      isTool: true,
      scope: 'read',
      description:
        "List CISA KEV catalog entries for a vendor and/or product name, for example vendor 'Microsoft' or product 'Exchange Server'. " +
        'Matching is case-insensitive and finds the text anywhere in vendorProject or product; give at least one of vendor or product, and both must match when both are given. ' +
        'Returns entries newest first (by dateAdded), at most limit entries (default 25, max 30), plus count (the number of matches) and truncated (true when more matches follow this page). ' +
        'To page, call again with offset raised by limit while truncated is true.',
      input: QueryByVendorProductInputSchema,
      handler: async (ctx, input: QueryByVendorProductInput) => {
        const catalog = await fetchCatalog(ctx, 'queryByVendorProduct');
        const vendor = input.vendor?.toLowerCase();
        const product = input.product?.toLowerCase();
        const matches = catalog.vulnerabilities.filter(
          (entry) =>
            (vendor === undefined || text(entry.vendorProject).toLowerCase().includes(vendor)) &&
            (product === undefined || text(entry.product).toLowerCase().includes(product))
        );
        return toPage(catalog, matches, input.offset, input.limit);
      },
    },

    queryByDateAdded: {
      isTool: true,
      scope: 'read',
      description:
        'List CISA KEV catalog entries that CISA added between startDate and endDate (YYYY-MM-DD, both days included; endDate defaults to today in UTC). ' +
        'Use it to find recently added known exploited vulnerabilities. ' +
        'Returns entries newest first, at most limit entries (default 25, max 30), plus count (the number of matches) and truncated (true when more matches follow this page). ' +
        'To page, call again with offset raised by limit while truncated is true.',
      input: QueryByDateAddedInputSchema,
      handler: async (ctx, input: QueryByDateAddedInput) => {
        const endDate = input.endDate ?? todayUtc();
        if (input.startDate > endDate) {
          throw new Error(
            `queryByDateAdded failed: startDate ${input.startDate} is after endDate ${endDate}`
          );
        }
        const catalog = await fetchCatalog(ctx, 'queryByDateAdded');
        const matches = catalog.vulnerabilities.filter(
          (entry) => text(entry.dateAdded) >= input.startDate && text(entry.dateAdded) <= endDate
        );
        return toPage(catalog, matches, input.offset, input.limit);
      },
    },
  },

  skill: [
    '## CISA KEV',
    '',
    'The CISA Known Exploited Vulnerabilities (KEV) catalog lists vulnerabilities that are known to be exploited in the wild.',
    '',
    '- To check one vulnerability, call `checkCve` with its CVE ID. inCatalog false is a normal answer: the CVE is not listed.',
    '- To find the known exploited vulnerabilities of a vendor or product, call `queryByVendorProduct`. Broad names such as Microsoft match hundreds of entries: check truncated, then narrow the search with product or page on with offset.',
    '- To find recent additions, call `queryByDateAdded` with startDate (and endDate if needed).',
    '- dueDate is the remediation deadline for US federal agencies; requiredAction says what to do.',
    '- knownRansomwareCampaignUse is Known when the vulnerability is known to be used in ransomware campaigns.',
  ].join('\n'),

  test: {
    enabled: true,
    description: i18n.translate('connectorSpecs.cisaKev.test.description', {
      defaultMessage:
        'Downloads the CISA KEV catalog once and checks that the response is a JSON document with a vulnerabilities list. Confirms that Kibana can reach www.cisa.gov.',
    }),
    handler: async (ctx) => {
      await fetchCatalog(ctx, 'Connector test');
      return {};
    },
  },
};
