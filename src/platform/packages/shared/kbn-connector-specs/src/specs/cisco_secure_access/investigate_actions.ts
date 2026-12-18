/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { apiUrl } from './client';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type { DomainIntelInput, IpAsnInput, IpIntelInput, UrlIntelInput } from './types';
import {
  DomainIntelInputSchema,
  IpAsnInputSchema,
  IpIntelInputSchema,
  UrlIntelInputSchema,
} from './types';

const INVESTIGATE_PATH = '/investigate/v2';

/** The categorization entry of one domain; Secure Access keys the answer by the domain name. */
const categorize = async (ctx: ActionContext, domain: string): Promise<unknown> => {
  const { data } = await ctx.client.get(
    apiUrl(ctx, `${INVESTIGATE_PATH}/domains/categorization/${encodeURIComponent(domain)}`),
    { params: { showLabels: true } }
  );
  return data?.[domain] ?? data?.[domain.toLowerCase()] ?? data;
};

export const investigateActions: ConnectorSpec['actions'] = {
  getDomainIntel: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getDomainIntel,
    input: DomainIntelInputSchema,
    handler: async (ctx, input: DomainIntelInput) => ({
      domain: input.domain,
      categorization: await categorize(ctx, input.domain),
    }),
  },

  getDomainRisk: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getDomainRisk,
    input: DomainIntelInputSchema,
    handler: async (ctx, input: DomainIntelInput) => {
      const { data } = await ctx.client.get(
        apiUrl(ctx, `${INVESTIGATE_PATH}/domains/risk-score/${encodeURIComponent(input.domain)}`)
      );
      return data;
    },
  },

  getIpIntel: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getIpIntel,
    input: IpIntelInputSchema,
    handler: async (ctx, input: IpIntelInput) => {
      const { data } = await ctx.client.get(
        apiUrl(ctx, `${INVESTIGATE_PATH}/pdns/ip/${encodeURIComponent(input.ip)}`),
        { params: { limit: input.limit, offset: input.offset } }
      );
      return data;
    },
  },

  getIpAsn: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getIpAsn,
    input: IpAsnInputSchema,
    handler: async (ctx, input: IpAsnInput) => {
      const { data } = await ctx.client.get(
        apiUrl(
          ctx,
          `${INVESTIGATE_PATH}/bgp_routes/ip/${encodeURIComponent(input.ip)}/as_for_ip.json`
        )
      );
      return data;
    },
  },

  getUrlIntel: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getUrlIntel,
    input: UrlIntelInputSchema,
    handler: async (ctx, input: UrlIntelInput) => {
      const host = new URL(input.url).hostname;
      return { url: input.url, host, categorization: await categorize(ctx, host) };
    },
  },
};
