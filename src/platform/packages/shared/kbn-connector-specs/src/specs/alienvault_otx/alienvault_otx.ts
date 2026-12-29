/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Example: AlienVault OTX Connector
 *
 * This demonstrates a community threat intelligence connector with:
 * - Indicator lookups (IP, domain, hash, URL)
 * - Threat pulse searching
 * - Pulse details retrieval
 * - Related pulse discovery
 *
 * MVP implementation focusing on core community intelligence actions.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { i18n } from '@kbn/i18n';
import type { ConnectorSpec } from '../../connector_spec';
import { defineEndpoints, serverUrl } from '../../endpoints/resolve_endpoints';
import endpointsJson from './endpoints.json';

// OTX documents no indicator length limit; URL indicators returned by getPulse can exceed 2048 characters.
const MAX_INDICATOR_LENGTH = 8192;

const ENDPOINTS = defineEndpoints(endpointsJson);
const OTX_API = serverUrl(ENDPOINTS, 'api');

// The sections OTX serves for each indicator type.
const INDICATOR_SECTIONS = {
  IPv4: ['general', 'reputation', 'geo', 'malware', 'url_list', 'passive_dns'],
  IPv6: ['general', 'reputation', 'geo', 'malware', 'url_list', 'passive_dns'],
  domain: ['general', 'geo', 'malware', 'url_list', 'passive_dns'],
  hostname: ['general', 'geo', 'malware', 'url_list', 'passive_dns'],
  url: ['general', 'url_list'],
  'FileHash-MD5': ['general', 'analysis'],
  'FileHash-SHA1': ['general', 'analysis'],
  'FileHash-SHA256': ['general', 'analysis'],
} as const;

type IndicatorType = keyof typeof INDICATOR_SECTIONS;

const INDICATOR_TYPES = Object.keys(INDICATOR_SECTIONS) as [IndicatorType, ...IndicatorType[]];

const SECTIONS = [
  'general',
  'reputation',
  'geo',
  'malware',
  'url_list',
  'passive_dns',
  'analysis',
] as const;

// OTX serves every kind of file hash under one path segment.
const indicatorUrl = (type: IndicatorType, indicator: string, section: string) =>
  `${OTX_API}/indicators/${type.startsWith('FileHash-') ? 'file' : type}/${indicator}/${section}`;

export const AlienVaultOTXConnector: ConnectorSpec = {
  metadata: {
    id: '.alienvault-otx',
    displayName: 'AlienVault OTX',
    description: i18n.translate('connectorSpecs.alienvaultOtx.metadata.description', {
      defaultMessage: 'Community-driven threat intelligence from Open Threat Exchange',
    }),
    minimumLicense: 'gold',
    supportedFeatureIds: ['workflows', 'agentBuilder'],
  },

  auth: {
    types: [{ type: 'api_key_header', defaults: { headerField: 'X-OTX-API-KEY' } }],
  },

  actions: {
    getIndicator: {
      isTool: true,
      scope: 'read',
      description:
        'Look up threat intelligence for a single indicator (IP, domain, hostname, URL, or file hash) in AlienVault OTX. ' +
        'Returns the requested section of indicator data (defaults to "general"); use getRelatedPulses to list the pulses referencing it.',
      input: lazySchema(() =>
        z
          .object({
            indicatorType: z.enum(INDICATOR_TYPES).describe('Indicator type'),
            indicator: z.string().max(MAX_INDICATOR_LENGTH).describe('Indicator value'),
            section: z
              .enum(SECTIONS)
              .optional()
              .describe(
                'Section to retrieve; defaults to general. IPv4 and IPv6: general, reputation, geo, malware, url_list, passive_dns. ' +
                  'domain and hostname: general, geo, malware, url_list, passive_dns. url: general, url_list. File hashes: general, analysis.'
              ),
          })
          .refine(
            ({ indicatorType, section }) =>
              section === undefined ||
              (INDICATOR_SECTIONS[indicatorType] as readonly string[]).includes(section),
            { message: 'OTX has no such section for this indicator type', path: ['section'] }
          )
      ),
      handler: async (ctx, input) => {
        const {
          indicatorType,
          indicator,
          section = 'general',
        } = input as {
          indicatorType: IndicatorType;
          indicator: string;
          section?: string;
        };
        const response = await ctx.client.get(indicatorUrl(indicatorType, indicator, section));
        return {
          indicator,
          type: indicatorType,
          data: response.data,
        };
      },
    },

    searchPulses: {
      isTool: true,
      scope: 'read',
      description:
        'Search all OTX pulses for a query, or without one, list the pulses from the feeds the API key is subscribed to. ' +
        'Returns a paginated list with total count and a next-page link; use getPulse for full details of one pulse.',
      input: lazySchema(() =>
        z.object({
          query: z.string().max(2000).optional().describe('Search query'),
          page: z.number().int().min(1).optional().default(1).describe('Page number'),
          limit: z
            .number()
            .int()
            .min(1)
            .max(100)
            .optional()
            .default(20)
            .describe('Results per page'),
        })
      ),
      handler: async (ctx, input) => {
        const {
          query,
          page = 1,
          limit = 20,
        } = input as {
          query?: string;
          page?: number;
          limit?: number;
        };
        const response = await ctx.client.get(
          query ? `${OTX_API}/search/pulses` : `${OTX_API}/pulses/subscribed`,
          { params: { ...(query && { q: query }), page, limit } }
        );
        return {
          count: response.data.count,
          results: response.data.results,
          next: response.data.next,
        };
      },
    },

    getPulse: {
      isTool: true,
      scope: 'read',
      description:
        'Get the full details of a single OTX pulse by ID, including name, description, author, timestamps, tags, and its indicators of compromise.',
      input: lazySchema(() =>
        z.object({
          pulseId: z.string().max(200).describe('Pulse ID'),
        })
      ),
      handler: async (ctx, input) => {
        const typedInput = input as { pulseId: string };
        const response = await ctx.client.get(`${OTX_API}/pulses/${typedInput.pulseId}`);
        return {
          id: response.data.id,
          name: response.data.name,
          description: response.data.description,
          author: response.data.author_name,
          created: response.data.created,
          modified: response.data.modified,
          tags: response.data.tags,
          indicators: response.data.indicators,
        };
      },
    },

    getRelatedPulses: {
      isTool: true,
      scope: 'read',
      description:
        'List the OTX pulses that reference a given indicator (IP, domain, hostname, URL, or file hash). ' +
        'Use this to find threat campaigns associated with an indicator; returns the pulse count and pulse summaries.',
      input: lazySchema(() =>
        z.object({
          indicatorType: z.enum(INDICATOR_TYPES).describe('Indicator type'),
          indicator: z.string().max(MAX_INDICATOR_LENGTH).describe('Indicator value'),
        })
      ),
      handler: async (ctx, input) => {
        const { indicatorType, indicator } = input as {
          indicatorType: IndicatorType;
          indicator: string;
        };
        // OTX lists an indicator's pulses in its general section; there is no pulses section.
        const response = await ctx.client.get(indicatorUrl(indicatorType, indicator, 'general'));
        return {
          indicator,
          count: response.data.pulse_info?.count,
          pulses: response.data.pulse_info?.pulses,
        };
      },
    },
  },

  test: {
    handler: async (ctx) => {
      await ctx.client.get(`${OTX_API}/pulses/subscribed`, {
        params: { limit: 1 },
      });
      return {};
    },
    description: i18n.translate('connectorSpecs.alienvaultOtx.test.description', {
      defaultMessage: 'Verifies AlienVault OTX API key',
    }),
    enabled: true,
  },
};
