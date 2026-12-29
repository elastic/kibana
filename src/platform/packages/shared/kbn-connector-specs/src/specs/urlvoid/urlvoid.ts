/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Example: URLVoid Connector
 *
 * This demonstrates a domain reputation connector with:
 * - Domain reputation scanning
 * - URL safety checking
 * - Domain information retrieval
 * - API usage statistics
 *
 * MVP implementation focusing on core domain reputation actions, on APIVoid's v2 API.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { i18n } from '@kbn/i18n';

import type { ConnectorSpec } from '../../connector_spec';
import { defineEndpoints, serverUrl } from '../../endpoints/resolve_endpoints';
import endpointsJson from './endpoints.json';

const ENDPOINTS = defineEndpoints(endpointsJson);
const APIVOID_URL = serverUrl(ENDPOINTS, 'api');

// DNS limits fully qualified domain names to 253 characters.
const DOMAIN_MAX_LENGTH = 253;
// The cap need only admit long legal URLs.
const URL_MAX_LENGTH = 8192;

interface BlacklistReport {
  engines?: Record<string, { name?: string; detected?: boolean }>;
  detections?: number;
  engines_count?: number;
}

interface RiskScore {
  result?: number;
}

const summarizeBlacklists = (report: BlacklistReport | undefined) => ({
  detections: report?.detections,
  enginesCount: report?.engines_count,
  flaggedBy: Object.values(report?.engines ?? {})
    .filter(({ detected }) => detected)
    .map(({ name }) => name),
});

export const URLVoidConnector: ConnectorSpec = {
  metadata: {
    id: '.urlvoid',
    displayName: 'URLVoid',
    description: i18n.translate('connectorSpecs.urlvoid.metadata.description', {
      defaultMessage: 'Domain and URL reputation checking via multi-engine scanning',
    }),
    minimumLicense: 'gold',
    supportedFeatureIds: ['workflows', 'agentBuilder'],
  },

  auth: {
    types: [{ type: 'api_key_header', defaults: { headerField: 'X-Api-Key' } }],
  },

  actions: {
    scanDomain: {
      isTool: true,
      scope: 'read',
      description:
        'Scan a domain against APIVoid blocklist engines and return its risk score (0-100), detection count, number of engines checked, and the engines that flagged it. Use this for a quick verdict on a bare domain; use getDomainInfo for registrar, owner, and domain age.',
      input: lazySchema(() =>
        z.object({
          domain: z.string().max(DOMAIN_MAX_LENGTH).describe('Domain name to scan'),
        })
      ),
      handler: async (ctx, input) => {
        const { domain } = input as { domain: string };
        const { data } = await ctx.client.post<{
          blacklists?: BlacklistReport;
          risk_score?: RiskScore;
        }>(`${APIVOID_URL}/domain-reputation`, { host: domain });
        return {
          domain,
          riskScore: data.risk_score?.result,
          ...summarizeBlacklists(data.blacklists),
        };
      },
    },

    checkUrl: {
      isTool: true,
      scope: 'read',
      description:
        "Check the reputation of a full URL with APIVoid. Returns the URL's risk score (0-100), the detection count, number of engines checked and engines that flagged its domain, and where it redirects. Use this when you have a URL rather than a bare domain.",
      input: lazySchema(() =>
        z.object({
          url: z.url().max(URL_MAX_LENGTH).describe('URL to check'),
        })
      ),
      handler: async (ctx, input) => {
        const { url } = input as { url: string };
        const { data } = await ctx.client.post<{
          domain_blacklist?: BlacklistReport;
          risk_score?: RiskScore;
          redirection?: { found?: boolean; external?: boolean; url?: string };
        }>(`${APIVOID_URL}/url-reputation`, { url });
        return {
          url,
          riskScore: data.risk_score?.result,
          ...summarizeBlacklists(data.domain_blacklist),
          redirection: data.redirection,
        };
      },
    },

    getDomainInfo: {
      isTool: true,
      scope: 'read',
      description:
        'Get registration details for a domain from APIVoid: whether it is registered, creation date, age in days, registrar, owner organization and country, and nameservers. Use this when investigating who owns a domain; use scanDomain for its reputation.',
      input: lazySchema(() =>
        z.object({
          domain: z.string().max(DOMAIN_MAX_LENGTH).describe('Domain name'),
        })
      ),
      handler: async (ctx, input) => {
        const { domain } = input as { domain: string };
        const { data } = await ctx.client.post<{
          domain_registered?: string;
          domain_creation_date?: string;
          domain_age_in_days?: number;
          registrar?: string;
          owner_organization?: string;
          owner_country?: string;
          nameservers?: Array<{ name?: string }>;
        }>(`${APIVOID_URL}/domain-info`, { host: domain });
        return {
          domain,
          registered: data.domain_registered,
          creationDate: data.domain_creation_date,
          ageInDays: data.domain_age_in_days,
          registrar: data.registrar,
          ownerOrganization: data.owner_organization,
          ownerCountry: data.owner_country,
          nameservers: data.nameservers?.map(({ name }) => name),
        };
      },
    },

    scanDomainStats: {
      isTool: true,
      scope: 'read',
      description:
        'Get APIVoid credit usage for the configured key: credits remaining and when they next reset. Use this to check quota before running many scans; it does not scan any domain.',
      input: lazySchema(() => z.object({})),
      handler: async (ctx) => {
        const { data } = await ctx.client.post<{
          credits?: { remained?: number; next_reset_datetime?: string };
        }>(`${APIVOID_URL}/account-info`);
        return {
          creditsRemaining: data.credits?.remained,
          nextReset: data.credits?.next_reset_datetime,
        };
      },
    },
  },

  test: {
    handler: async (ctx) => {
      await ctx.client.post(`${APIVOID_URL}/account-info`);
      return {};
    },
    description: i18n.translate('connectorSpecs.urlvoid.test.description', {
      defaultMessage: 'Verifies URLVoid API key',
    }),
    enabled: true,
  },
};
