/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * CrowdSec CTI connector
 *
 * What the CrowdSec cloud knows about an IP address, through the CTI API (/v2). It is another
 * product than the CrowdSec Security Engine, which blocks addresses on the user's own servers.
 * Every action reads with one request and nothing is retried.
 *
 * Auth: api_key_header, with a CTI API key in x-api-key.
 */

import { isAxiosError } from 'axios';
import { isPlainObject, pick } from 'lodash';
import { i18n } from '@kbn/i18n';
import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import {
  BatchLookupIpsInputSchema,
  GetFireListInputSchema,
  GetIpReputationInputSchema,
  SearchCtiInputSchema,
} from './types';
import type {
  BatchLookupIpsInput,
  GetFireListInput,
  GetIpReputationInput,
  SearchCtiInput,
} from './types';

const CTI_URL = 'https://cti.api.crowdsec.net/v2';

const REPUTATION_FIELDS = [
  'ip',
  'reputation',
  'confidence',
  'behaviors',
  'attack_details',
  'background_noise',
  'background_noise_score',
  'history',
  'scores',
  'classifications',
  'cves',
  'as_name',
  'location',
];

const FIRE_FIELDS = [
  'ip',
  'state',
  'expiration',
  'reputation',
  'confidence',
  'background_noise_score',
  'behaviors',
];

type CtiItem = Record<string, unknown>;

interface CtiPage {
  items: CtiItem[];
  _links: { next?: { href: string } };
}

/** Sends one request to the CTI API and adds the message of CrowdSec to a failed one. */
const ctiGet = async <T>(
  ctx: ActionContext,
  path: string,
  params?: Record<string, string | number | undefined>
): Promise<T> => {
  try {
    const { data } = await ctx.client.get<T>(`${CTI_URL}${path}`, { params });
    // A proxy or a portal can answer HTTP 200 with a web page, which must not look like an address
    // that CrowdSec knows.
    if (!isPlainObject(data)) {
      throw new Error(
        'The answer is not a JSON object, so it does not come from the CrowdSec CTI API. Check whether a proxy or a portal answered instead.'
      );
    }
    return data;
  } catch (error) {
    if (isAxiosError<{ message?: string }>(error)) {
      const message = error.response?.data?.message;
      if (message) {
        error.message = `${error.message}: ${message}`;
      }
    }
    throw error;
  }
};

/** Reads one page of addresses. CrowdSec links to the next page as long as there is one. */
const ctiGetPage = async (
  ctx: ActionContext,
  path: string,
  input: SearchCtiInput | GetFireListInput
) => {
  const { items, _links: links } = await ctiGet<Partial<CtiPage>>(ctx, path, input);
  if (!items || !links) {
    throw new Error(
      'CrowdSec did not return a page of addresses. Check whether a proxy or a portal answered instead.'
    );
  }
  return { items, nextPage: links.next ? input.page + 1 : null };
};

export const CrowdSecCti: ConnectorSpec = {
  metadata: {
    id: '.crowdsec_cti',
    displayName: 'CrowdSec CTI',
    description: i18n.translate('connectorSpecs.crowdsecCti.metadata.description', {
      defaultMessage:
        'Check the reputation of IP addresses, search CrowdSec threat intelligence, and list the community blocklist.',
    }),
    minimumLicense: 'enterprise',
    isTechnicalPreview: true,
    supportedFeatureIds: ['agentBuilder', 'workflows'],
  },

  auth: {
    types: [
      {
        type: 'api_key_header',
        defaults: { headerField: 'x-api-key' },
        overrides: {
          meta: {
            'x-api-key': {
              label: i18n.translate('connectorSpecs.crowdsecCti.auth.apiKey.label', {
                defaultMessage: 'CrowdSec CTI API key',
              }),
              helpText: i18n.translate('connectorSpecs.crowdsecCti.auth.apiKey.helpText', {
                defaultMessage:
                  'In the CrowdSec Console, open Settings, CTI API Keys. searchCti, getFireList, and batchLookupIps need a commercial CrowdSec CTI subscription.',
              }),
            },
          },
        },
      },
    ],
  },

  actions: {
    getIpReputation: {
      isTool: true,
      scope: 'read',
      description:
        "Get what CrowdSec knows about one IP address: reputation, confidence, behaviors, attack scenarios, background noise, first and last seen. Returns found: false when CrowdSec has no information on the address. found: false, or reputation unknown, doesn't mean that the address is safe. An address with a classifications.false_positives tag must not be treated as malicious. In scores, a high trust means reliable reports, not a safe address. Each call uses the quota of the key.",
      input: GetIpReputationInputSchema,
      handler: async (ctx, { ip }: GetIpReputationInput) => {
        try {
          const data = await ctiGet<CtiItem>(ctx, `/smoke/${encodeURIComponent(ip)}`);
          if (!data.ip) {
            throw new Error(
              `CrowdSec did not say whether it knows ${ip}. Check whether a proxy or a portal answered instead.`
            );
          }
          return { found: true, ...pick(data, REPUTATION_FIELDS) };
        } catch (error) {
          // CrowdSec's own client reads a 404 as an address that it does not know.
          if (isAxiosError(error) && error.response?.status === 404) {
            return { found: false, ip };
          }
          throw error;
        }
      },
    },

    searchCti: {
      isTool: true,
      scope: 'read',
      description:
        'Search the CrowdSec CTI with a Lucene query, for example as_name:AMAZON-02. since is required: only the addresses updated within this duration, for example 1h or 3d. Returns items and nextPage, which is null on the last page. Needs a commercial CrowdSec CTI subscription.',
      input: SearchCtiInputSchema,
      handler: async (ctx, input: SearchCtiInput) => ctiGetPage(ctx, '/smoke/search', input),
    },

    getFireList: {
      isTool: true,
      scope: 'read',
      description:
        'List the addresses of the CrowdSec community blocklist. Block only the items with state validated, and only until expiration: refused means that CrowdSec removed the address, for example as a false positive. Returns items and nextPage, which is null on the last page. Above about 500 items per page, use a workflow step with max-step-size. Needs a commercial CrowdSec CTI subscription.',
      input: GetFireListInputSchema,
      handler: async (ctx, input: GetFireListInput) => {
        const { items, nextPage } = await ctiGetPage(ctx, '/fire', input);
        return { items: items.map((item) => pick(item, FIRE_FIELDS)), nextPage };
      },
    },

    batchLookupIps: {
      isTool: true,
      scope: 'read',
      description:
        'Get the CrowdSec reputation of up to 50 IP addresses in one call. Returns items, total and not_found, the number of addresses that CrowdSec has no information on. The rule on classifications.false_positives of getIpReputation applies. Needs a commercial CrowdSec CTI subscription.',
      input: BatchLookupIpsInputSchema,
      handler: async (ctx, { ips }: BatchLookupIpsInput) =>
        ctiGet<{ items: CtiItem[]; total: number; not_found: number }>(ctx, '/smoke', {
          ips: ips.join(','),
        }),
    },
  },

  test: {
    enabled: true,
    description: i18n.translate('connectorSpecs.crowdsecCti.test.description', {
      defaultMessage: 'Reads the plan of the API key, to check that CrowdSec accepts the key.',
    }),
    handler: async (ctx) => {
      await ctiGet(ctx, '/info');
      return {};
    },
  },
};
