/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Example: GreyNoise Connector
 *
 * This demonstrates a threat intelligence connector with:
 * - IP context and classification
 * - Quick noise status lookup
 * - Metadata retrieval
 * - RIOT (Rule It Out) benign service detection
 *
 * MVP implementation focusing on core noise detection actions.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { i18n } from '@kbn/i18n';
import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { defineEndpoints, serverUrl } from '../../endpoints/resolve_endpoints';
import endpointsJson from './endpoints.json';

const ENDPOINTS = defineEndpoints(endpointsJson);
const GREYNOISE_URL = serverUrl(ENDPOINTS, 'api');

const IpInputSchema = lazySchema(() =>
  z.object({
    ip: z.ipv4().max(45).describe('IPv4 address, e.g. 8.8.8.8'),
  })
);

interface IpLookup {
  business_service_intelligence?: {
    found?: boolean;
    category?: string;
    name?: string;
    description?: string;
    explanation?: string;
    last_updated?: string;
    trust_level?: string;
  };
  internet_scanner_intelligence?: {
    found?: boolean;
    classification?: string;
    first_seen?: string;
    last_seen?: string;
    actor?: string;
    tags?: Array<{ name?: string }>;
    metadata?: {
      asn?: string;
      source_city?: string;
      source_country?: string;
      source_country_code?: string;
      organization?: string;
      rdns?: string;
      category?: string;
    };
  };
}

const lookupIp = async (ctx: ActionContext, ip: string, quick?: boolean): Promise<IpLookup> => {
  const { data } = await ctx.client.get<IpLookup>(`${GREYNOISE_URL}/v3/ip/${ip}`, {
    ...(quick && { params: { quick } }),
  });
  return data;
};

export const GreyNoiseConnector: ConnectorSpec = {
  metadata: {
    id: '.greynoise',
    displayName: 'GreyNoise',
    description: i18n.translate('connectorSpecs.greynoise.metadata.description', {
      defaultMessage: 'Internet scanning noise detection and classification',
    }),
    minimumLicense: 'gold',
    supportedFeatureIds: ['workflows', 'agentBuilder'],
  },

  auth: {
    types: [{ type: 'api_key_header', defaults: { headerField: 'key' } }],
  },

  actions: {
    getIpContext: {
      isTool: true,
      scope: 'read',
      description:
        'Get full GreyNoise context for an IPv4 address: whether it was seen scanning the internet, its classification (benign, malicious, unknown), first/last seen dates, actor, and tag names. ' +
        'Use quickLookup instead when only a fast noise yes/no is needed.',
      input: IpInputSchema,
      handler: async (ctx, input) => {
        const { ip } = input as { ip: string };
        const { internet_scanner_intelligence: scanner } = await lookupIp(ctx, ip);
        return {
          ip,
          seen: scanner?.found,
          classification: scanner?.classification,
          firstSeen: scanner?.first_seen,
          lastSeen: scanner?.last_seen,
          actor: scanner?.actor,
          tags: scanner?.tags?.map(({ name }) => name),
        };
      },
    },

    quickLookup: {
      isTool: true,
      scope: 'read',
      description:
        'Quickly check whether an IPv4 address is known internet background noise. ' +
        'Returns a noise boolean and its classification, plus whether it belongs to a known benign business service (RIOT); use getIpContext for detailed context.',
      input: IpInputSchema,
      handler: async (ctx, input) => {
        const { ip } = input as { ip: string };
        const { internet_scanner_intelligence: scanner, business_service_intelligence: business } =
          await lookupIp(ctx, ip, true);
        return {
          ip,
          noise: scanner?.found,
          classification: scanner?.classification,
          riot: business?.found,
        };
      },
    },

    getMetadata: {
      isTool: true,
      scope: 'read',
      description:
        'Get network and geolocation metadata for an IPv4 address from GreyNoise, including ASN, city, country, owning organization, reverse DNS, and network category. ' +
        'GreyNoise only has metadata for IPs it has seen scanning the internet.',
      input: IpInputSchema,
      handler: async (ctx, input) => {
        const { ip } = input as { ip: string };
        const { internet_scanner_intelligence: scanner } = await lookupIp(ctx, ip);
        const metadata = scanner?.metadata;
        return {
          ip,
          asn: metadata?.asn,
          city: metadata?.source_city,
          country: metadata?.source_country,
          countryCode: metadata?.source_country_code,
          organization: metadata?.organization,
          rdns: metadata?.rdns,
          category: metadata?.category,
        };
      },
    },

    riotLookup: {
      isTool: true,
      scope: 'read',
      description:
        'Check whether an IPv4 address belongs to a known benign business service (GreyNoise RIOT dataset, e.g. CDNs, DNS resolvers, cloud providers). ' +
        'Use this to rule out false positives; returns the service name, category, description, trust level, and last update time.',
      input: IpInputSchema,
      handler: async (ctx, input) => {
        const { ip } = input as { ip: string };
        const { business_service_intelligence: business } = await lookupIp(ctx, ip);
        return {
          ip,
          riot: business?.found,
          category: business?.category,
          name: business?.name,
          description: business?.description,
          explanation: business?.explanation,
          trustLevel: business?.trust_level,
          lastUpdated: business?.last_updated,
        };
      },
    },
  },

  test: {
    handler: async (ctx) => {
      await ctx.client.get(`${GREYNOISE_URL}/ping`);
      return {};
    },
    description: i18n.translate('connectorSpecs.greynoise.test.description', {
      defaultMessage: 'Verifies GreyNoise API key',
    }),
    enabled: true,
  },
};
