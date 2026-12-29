/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Example: Shodan Connector
 *
 * This demonstrates an asset discovery connector with:
 * - Host and service searching
 * - Detailed host information
 * - Result counting
 * - Service enumeration
 *
 * MVP implementation focusing on core asset discovery actions.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { i18n } from '@kbn/i18n';
import type { ConnectorSpec } from '../../connector_spec';
import { defineEndpoints, serverUrl } from '../../endpoints/resolve_endpoints';
import endpointsJson from './endpoints.json';

const ENDPOINTS = defineEndpoints(endpointsJson);
const SHODAN_URL = serverUrl(ENDPOINTS, 'api');

export const ShodanConnector: ConnectorSpec = {
  metadata: {
    id: '.shodan',
    displayName: 'Shodan',
    description: i18n.translate('connectorSpecs.shodan.metadata.description', {
      defaultMessage: 'Internet-wide asset discovery and vulnerability scanning',
    }),
    minimumLicense: 'gold',
    supportedFeatureIds: ['workflows', 'agentBuilder'],
  },

  auth: {
    types: [{ type: 'api_key_header', defaults: { headerField: 'X-Api-Key' } }],
  },

  actions: {
    searchHosts: {
      isTool: true,
      scope: 'read',
      description:
        'Search Shodan for internet-exposed hosts and services using Shodan query syntax (e.g. "apache country:DE port:443"). ' +
        'Returns matching host banners, the total match count, and facets; use countResults when only totals are needed (it does not consume query credits).',
      input: lazySchema(() =>
        z.object({
          query: z
            .string()
            .max(2000)
            .describe('Shodan search query, e.g. "nginx port:443 country:US"'),
          page: z.number().int().min(1).optional().default(1).describe('Page number'),
        })
      ),
      handler: async (ctx, input) => {
        const typedInput = input as { query: string; page?: number };
        const apiKey = ctx.secrets?.authType === 'api_key_header' ? ctx.secrets['X-Api-Key'] : '';
        const response = await ctx.client.get(`${SHODAN_URL}/shodan/host/search`, {
          params: {
            query: typedInput.query,
            page: typedInput.page || 1,
            key: apiKey,
          },
        });
        return {
          matches: response.data.matches,
          total: response.data.total,
          facets: response.data.facets,
        };
      },
    },

    getHostInfo: {
      isTool: true,
      scope: 'read',
      description:
        'Get everything Shodan knows about a single IPv4 address: open ports, hostnames, location, organization, and per-service banner data.',
      input: lazySchema(() =>
        z.object({
          ip: z.ipv4().max(45).describe('IP address'),
        })
      ),
      handler: async (ctx, input) => {
        const typedInput = input as { ip: string };
        const apiKey = ctx.secrets?.authType === 'api_key_header' ? ctx.secrets['X-Api-Key'] : '';
        const response = await ctx.client.get(`${SHODAN_URL}/shodan/host/${typedInput.ip}`, {
          params: { key: apiKey },
        });
        return {
          ip: response.data.ip_str,
          ports: response.data.ports,
          hostnames: response.data.hostnames,
          city: response.data.city,
          country: response.data.country_name,
          org: response.data.org,
          data: response.data.data,
        };
      },
    },

    countResults: {
      isTool: true,
      scope: 'read',
      description:
        'Count the Shodan hosts matching a search query without returning the hosts themselves, optionally broken down by facets. ' +
        'Use this to size exposure before running searchHosts; returns the total and facet buckets.',
      input: lazySchema(() =>
        z.object({
          query: z
            .string()
            .max(2000)
            .describe('Shodan search query, e.g. "nginx port:443 country:US"'),
          facets: z
            .string()
            .max(1000)
            .optional()
            .describe('Comma-separated facets to include, e.g. "country,org:10"'),
        })
      ),
      handler: async (ctx, input) => {
        const typedInput = input as { query: string; facets?: string };
        const apiKey = ctx.secrets?.authType === 'api_key_header' ? ctx.secrets['X-Api-Key'] : '';
        const response = await ctx.client.get(`${SHODAN_URL}/shodan/host/count`, {
          params: {
            query: typedInput.query,
            ...(typedInput.facets && { facets: typedInput.facets }),
            key: apiKey,
          },
        });
        return {
          total: response.data.total,
          facets: response.data.facets,
        };
      },
    },

    getServices: {
      isTool: true,
      scope: 'read',
      description:
        'List the services (protocols) Shodan crawls, as a map of service name to description. Useful for building valid search queries.',
      input: lazySchema(() => z.object({})),
      handler: async (ctx) => {
        const apiKey = ctx.secrets?.authType === 'api_key_header' ? ctx.secrets['X-Api-Key'] : '';
        const response = await ctx.client.get(`${SHODAN_URL}/shodan/services`, {
          params: { key: apiKey },
        });
        return {
          services: response.data,
        };
      },
    },
  },

  test: {
    handler: async (ctx) => {
      const apiKey = ctx.secrets?.authType === 'api_key_header' ? ctx.secrets['X-Api-Key'] : '';
      await ctx.client.get(`${SHODAN_URL}/shodan/host/8.8.8.8`, {
        params: { key: apiKey },
      });
      return {};
    },
    description: i18n.translate('connectorSpecs.shodan.test.description', {
      defaultMessage: 'Verifies Shodan API key',
    }),
    enabled: true,
  },
};
