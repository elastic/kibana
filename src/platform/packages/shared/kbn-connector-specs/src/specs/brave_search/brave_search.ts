/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Brave Search Connector
 *
 * Provides web search capabilities using the Brave Search API.
 * Features:
 * - Web search with customizable parameters
 * - Support for localization and safe search
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { i18n } from '@kbn/i18n';
import type { ConnectorSpec } from '../../connector_spec';
import { defineEndpoints, serverUrl } from '../../endpoints/resolve_endpoints';
import endpointsJson from './endpoints.json';

const ENDPOINTS = defineEndpoints(endpointsJson);
const BRAVE_SEARCH_URL = serverUrl(ENDPOINTS, 'api');

const DEFAULT_COUNT = 10;
const DEFAULT_OFFSET = 0;
// Brave Search API limit: offset counts pages of `count` results, at most 9.
const MAX_OFFSET = 9;
// Brave Search API limit: queries are at most 400 characters and 50 words.
const QUERY_MAX_LENGTH = 400;
const QUERY_MAX_WORDS = 50;
const MAX_COUNT = 20;

export const BraveSearchConnector: ConnectorSpec = {
  metadata: {
    id: '.brave-search',
    displayName: 'Brave Search',
    description: i18n.translate('connectorSpecs.braveSearch.metadata.description', {
      defaultMessage: 'Search the web using Brave Search API for privacy-focused results',
    }),
    minimumLicense: 'enterprise',
    isTechnicalPreview: true,
    supportedFeatureIds: ['workflows', 'agentBuilder', 'contextEngine'],
  },

  auth: {
    types: [{ type: 'api_key_header', defaults: { headerField: 'X-Subscription-Token' } }],
  },

  actions: {
    webSearch: {
      isTool: true,
      scope: 'read',
      description:
        'Search the web using Brave Search. Returns a list of results with titles, URLs, and descriptions for a given query. Supports pagination via count and offset parameters.',
      input: lazySchema(() =>
        z.object({
          q: z
            .string()
            .max(QUERY_MAX_LENGTH)
            .refine(
              (value) => value.trim().split(/\s+/).filter(Boolean).length <= QUERY_MAX_WORDS,
              {
                message: `Search query must be at most ${QUERY_MAX_WORDS} words`,
              }
            )
            .describe(
              `Search query (max ${QUERY_MAX_LENGTH} characters and ${QUERY_MAX_WORDS} words)`
            ),
          count: z
            .number()
            .int()
            .min(1)
            .max(MAX_COUNT)
            .optional()
            .default(DEFAULT_COUNT)
            .describe(`Number of results to return (max ${MAX_COUNT})`),
          offset: z
            .number()
            .int()
            .min(0)
            .max(MAX_OFFSET)
            .optional()
            .default(DEFAULT_OFFSET)
            .describe(
              `Zero-based page of results to return, in pages of count results (max ${MAX_OFFSET})`
            ),
        })
      ),
      output: lazySchema(() =>
        z.object({
          query: z.any().describe('Original query information'),
          results: z.array(z.any()).describe('Array of search results'),
          type: z.string().describe('Search type'),
        })
      ),
      handler: async (ctx, input) => {
        const typedInput = input as {
          q: string;
          count?: number;
          offset?: number;
        };

        const params: Record<string, string | number> = {
          q: typedInput.q,
          count: typedInput.count || DEFAULT_COUNT,
          offset: typedInput.offset || DEFAULT_OFFSET,
        };

        const response = await ctx.client.get(BRAVE_SEARCH_URL, {
          params,
          headers: {
            Accept: 'application/json',
            'Accept-Encoding': 'gzip',
          },
        });

        return {
          query: response.data.query,
          results: response.data.web?.results || [],
          type: response.data.type,
        };
      },
    },
  },

  test: {
    handler: async (ctx) => {
      await ctx.client.get(BRAVE_SEARCH_URL, {
        params: {
          q: 'test',
          count: 1,
        },
        headers: {
          Accept: 'application/json',
          'Accept-Encoding': 'gzip',
        },
      });
      return {};
    },
    description: i18n.translate('connectorSpecs.braveSearch.test.description', {
      defaultMessage: 'Verifies Brave Search API key and connection',
    }),
    enabled: true,
  },
};
