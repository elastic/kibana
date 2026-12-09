/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { apiUrl, objectOrEmpty } from './client';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type { DomainIntelInput, IpIntelInput, UrlIntelInput } from './types';
import { DomainIntelInputSchema, IpIntelInputSchema, UrlIntelInputSchema } from './types';

const INVESTIGATE_PATH = '/investigate/v2';

/** The categorization entry of one domain; Secure Access keys the answer by the domain name. */
const categorize = async (ctx: ActionContext, domain: string): Promise<unknown> => {
  const { data } = await ctx.client.get(
    apiUrl(ctx, `${INVESTIGATE_PATH}/domains/categorization/${encodeURIComponent(domain)}`),
    { params: { showLabels: true } }
  );
  const body = objectOrEmpty(data);
  return body[domain] ?? body[domain.toLowerCase()] ?? data;
};

export const investigateActions: ConnectorSpec['actions'] = {
  getDomainIntel: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getDomainIntel,
    input: DomainIntelInputSchema,
    handler: async (ctx, input: DomainIntelInput) => {
      const categorization = await categorize(ctx, input.domain);
      const { data: risk } = await ctx.client.get(
        apiUrl(ctx, `${INVESTIGATE_PATH}/domains/risk-score/${encodeURIComponent(input.domain)}`)
      );
      return { domain: input.domain, categorization, risk };
    },
  },

  getIpIntel: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getIpIntel,
    input: IpIntelInputSchema,
    handler: async (ctx, input: IpIntelInput) => {
      const ip = encodeURIComponent(input.ip);
      const { data: pdns } = await ctx.client.get(
        apiUrl(ctx, `${INVESTIGATE_PATH}/pdns/ip/${ip}`),
        { params: { limit: input.limit, offset: input.offset } }
      );
      if (!z.ipv4().safeParse(input.ip).success) {
        return { ip: input.ip, pdns, asn: null, asnError: null };
      }
      try {
        const { data: asn } = await ctx.client.get(
          apiUrl(ctx, `${INVESTIGATE_PATH}/bgp_routes/ip/${ip}/as_for_ip.json`)
        );
        return { ip: input.ip, pdns, asn, asnError: null };
      } catch (error) {
        // The AS data is secondary: its failure is reported next to the passive DNS result.
        return { ip: input.ip, pdns, asn: null, asnError: (error as Error).message };
      }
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
