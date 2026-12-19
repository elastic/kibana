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
  CveApiResponse,
  GetCveHistoryInput,
  GetCveInput,
  SearchCvesInput,
  SearchProductsInput,
} from './types';
import {
  GetCveHistoryInputSchema,
  GetCveInputSchema,
  SearchCvesInputSchema,
  SearchProductsInputSchema,
} from './types';

const NVD_API = 'https://services.nvd.nist.gov/rest/json';
const CVES_URL = `${NVD_API}/cves/2.0`;
const CVE_HISTORY_URL = `${NVD_API}/cvehistory/2.0`;
const CPES_URL = `${NVD_API}/cpes/2.0`;

const MAX_WINDOW_MS = 120 * 24 * 60 * 60 * 1000;

/**
 * NVD answers a rejected request with an empty body and the reason in the `message` response
 * header, so the header text goes into the error message. The axios error is rethrown as is.
 */
const nvdGet = async <T>(
  ctx: ActionContext,
  url: string,
  params: Record<string, unknown>,
  failure: string
): Promise<T> => {
  try {
    const response = await ctx.client.get(url, { params });
    return response.data as T;
  } catch (error) {
    const response = (
      error as { response?: { status?: number; headers?: Record<string, unknown> } }
    ).response;
    if (response?.status !== undefined) {
      const reason = response.headers?.message;
      (error as Error).message =
        `${failure} (HTTP ${response.status})${reason ? `: ${reason}` : ''}`;
    }
    throw error;
  }
};

/** Query parameters from the action input: unset inputs are left out, true flags are sent bare. */
const toParams = (input: object): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(input)
      .filter(([, value]) => value !== undefined && value !== false)
      .map(([name, value]) => [name, value === true ? '' : value])
  );

const checkWindow = (action: string, start?: string, end?: string) => {
  if (start && end && Date.parse(end) - Date.parse(start) > MAX_WINDOW_MS) {
    throw new Error(
      `${action}: ${start} to ${end} spans more than 120 days, the NVD maximum; split the window into several calls`
    );
  }
};

export const Nvd: ConnectorSpec = {
  metadata: {
    id: '.nvd',
    displayName: 'National Vulnerability Database (NVD)',
    description: i18n.translate('connectorSpecs.nvd.metadata.description', {
      defaultMessage:
        'Look up CVE records, CVE change history and product names (CPE) in the NIST National Vulnerability Database',
    }),
    minimumLicense: 'enterprise',
    isTechnicalPreview: true,
    supportedFeatureIds: ['agentBuilder', 'workflows'],
  },

  auth: {
    types: [
      {
        type: 'api_key_header',
        isRecommended: true,
        defaults: { headerField: 'apiKey' },
        overrides: {
          label: i18n.translate('connectorSpecs.nvd.auth.apiKeyHeader.label', {
            defaultMessage: 'NVD API key (raises the NVD request limit)',
          }),
          meta: {
            headerField: { hidden: true },
          },
        },
      },
      {
        type: 'none',
        defaults: {},
        overrides: {
          label: i18n.translate('connectorSpecs.nvd.auth.none.label', {
            defaultMessage: 'No API key (lower NVD request limit)',
          }),
        },
      },
    ],
  },

  skill: [
    'The National Vulnerability Database (NVD) is the public US government catalog of CVE records.',
    '- getCve returns full records for known CVE ids (description, CVSS metrics, CWE weaknesses, affected products, references, CISA KEV fields).',
    '- searchCves finds CVEs by keyword, product (cpeName or virtualMatchString), severity, KEV membership, or a published or last-modified window.',
    '- To find the CVEs of a product, call searchProducts first and pass a returned cpeName to searchCves.',
    '- getCveHistory shows how NVD changed a CVE record over time (analysis, scores, references).',
    '- Search actions return one page. Request the next page with startIndex = startIndex + resultsPerPage while that is below totalResults.',
    '- CVE records are large: keep resultsPerPage small (searchCves defaults to 3) so the result fits the response size limit.',
    '- Date windows span at most 120 days; split longer periods into several calls.',
    '- A recently published CVE may have no metrics yet; that is not an error.',
  ].join('\n'),

  actions: {
    getCve: {
      isTool: true,
      scope: 'read',
      description:
        'Get the NVD records of up to 10 CVE ids (for example CVE-2021-44228): description, CVSS metrics when scored, CWE weaknesses, affected products (CPE configurations), references, vulnStatus, published and lastModified dates, and the CISA KEV fields when the CVE is in the KEV catalog. Ids NVD does not know are listed in notFound; the call fails only when none is known. Each id is one NVD request, and without an API key NVD allows 5 requests per rolling 30 seconds, so look up at most 5 ids at a time without a key (up to 10 with a key). One CVE record can be tens of KB, so ask only for the ids you need. If a lookup fails, the call fails and the error names the ids looked up before the failure and the ids not attempted. Use searchCves to find CVE ids.',
      input: GetCveInputSchema,
      handler: async (ctx, input: GetCveInput) => {
        const vulnerabilities: CveApiResponse['vulnerabilities'] = [];
        const notFound: string[] = [];
        const cveIds = [...new Set(input.cveIds)];
        for (const [index, cveId] of cveIds.entries()) {
          let data: CveApiResponse;
          try {
            data = await nvdGet<CveApiResponse>(
              ctx,
              CVES_URL,
              { cveId },
              `getCve failed for ${cveId}`
            );
          } catch (error) {
            const lookedUp = cveIds.slice(0, index);
            const notAttempted = cveIds.slice(index + 1);
            (error as Error).message += [
              lookedUp.length ? `; looked up before the failure: ${lookedUp.join(', ')}` : '',
              notAttempted.length ? `; not attempted: ${notAttempted.join(', ')}` : '',
            ].join('');
            throw error;
          }
          if (data.vulnerabilities.length > 0) {
            vulnerabilities.push(data.vulnerabilities[0]);
          } else {
            notFound.push(cveId);
          }
        }
        if (vulnerabilities.length === 0) {
          throw new Error(`getCve found none of the requested CVE ids: ${notFound.join(', ')}`);
        }
        return { vulnerabilities, notFound };
      },
    },

    searchCves: {
      isTool: true,
      scope: 'read',
      description:
        'Search NVD CVE records by keyword, product (cpeName from searchProducts, or a partial CPE in virtualMatchString), CVSS v3 or v4 severity, CISA KEV membership (hasKev), or a published or last-modified window of at most 120 days. Rejected CVEs are included unless noRejected is true. Returns one page: totalResults, startIndex, resultsPerPage and vulnerabilities[] with the same CVE fields as getCve. A page can be large (one CVE record can be tens of KB): keep resultsPerPage small (default 3, NVD maximum 2000).',
      input: SearchCvesInputSchema,
      handler: async (ctx, input: SearchCvesInput) => {
        checkWindow('searchCves', input.pubStartDate, input.pubEndDate);
        checkWindow('searchCves', input.lastModStartDate, input.lastModEndDate);
        return nvdGet(ctx, CVES_URL, toParams(input), 'searchCves failed');
      },
    },

    getCveHistory: {
      isTool: true,
      scope: 'read',
      description:
        'Get the NVD change events of one CVE id and/or a change window of at most 120 days. Each cveChanges[].change has cveId, eventName, created and details[] (action, type, oldValue, newValue). Returns one page: totalResults, startIndex, resultsPerPage and cveChanges[]. A page can be large: keep resultsPerPage small (default 20, NVD maximum 5000).',
      input: GetCveHistoryInputSchema,
      handler: async (ctx, input: GetCveHistoryInput) => {
        checkWindow('getCveHistory', input.changeStartDate, input.changeEndDate);
        return nvdGet(ctx, CVE_HISTORY_URL, toParams(input), 'getCveHistory failed');
      },
    },

    searchProducts: {
      isTool: true,
      scope: 'read',
      description:
        'Search the NVD product dictionary (CPE) by keywordSearch or a partial CPE 2.3 cpeMatchString. Returns one page: totalResults, startIndex, resultsPerPage and products[].cpe with cpeName, cpeNameId, deprecated, titles and refs. Pass a cpeName to searchCves to find the CVEs of that product. A page can be large: keep resultsPerPage small (default 50, NVD maximum 10000).',
      input: SearchProductsInputSchema,
      handler: async (ctx, input: SearchProductsInput) =>
        nvdGet(ctx, CPES_URL, toParams(input), 'searchProducts failed'),
    },
  },

  test: {
    enabled: true,
    description: i18n.translate('connectorSpecs.nvd.test.description', {
      defaultMessage: 'Looks up CVE-2021-44228 to check that NVD answers and accepts the API key.',
    }),
    handler: async (ctx: ActionContext) => {
      const data = await nvdGet<CveApiResponse>(
        ctx,
        CVES_URL,
        { cveId: 'CVE-2021-44228' },
        'Connection test failed'
      );
      if (data?.vulnerabilities?.[0]?.cve?.id !== 'CVE-2021-44228') {
        throw new Error('Connection test failed: NVD did not return CVE-2021-44228');
      }
      return {
        message:
          ctx.secrets?.authType === 'api_key_header'
            ? 'Connected to NVD with the API key'
            : 'Connected to NVD without an API key',
      };
    },
  },
};
