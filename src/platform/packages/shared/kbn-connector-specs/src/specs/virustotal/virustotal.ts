/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Example: VirusTotal Connector
 *
 * This demonstrates a threat intelligence connector with:
 * - File hash scanning (MD5, SHA-1, SHA-256)
 * - URL and domain analysis
 * - Analysis result retrieval
 * - File submission for analysis
 * - IP address reputation lookups
 *
 * MVP implementation focusing on core threat intelligence actions.
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import type { ConnectorSpec } from '../../connector_spec';
import { defineEndpoints, serverUrl } from '../../endpoints/resolve_endpoints';
import endpointsJson from './endpoints.json';

const ENDPOINTS = defineEndpoints(endpointsJson);
const VIRUSTOTAL_API_BASE_URL = serverUrl(ENDPOINTS, 'api');
const VIRUSTOTAL_RESOURCE_TYPES = ['analysis', 'url', 'domain', 'ip', 'file'] as const;
const VIRUSTOTAL_DOMAIN_REGEX = z.regexes.domain;
const VIRUSTOTAL_DOMAIN_SCHEMA = lazySchema(() => z.string().regex(VIRUSTOTAL_DOMAIN_REGEX));
const VIRUSTOTAL_URL_SCHEMA = lazySchema(() =>
  z.url({
    protocol: /^https?$/,
    hostname: VIRUSTOTAL_DOMAIN_REGEX,
  })
);

// VirusTotal accepts direct file uploads up to 32 MB: https://docs.virustotal.com/reference/files-scan
const VIRUSTOTAL_MAX_FILE_MB = 32;
const VIRUSTOTAL_MAX_FILE_BYTES = VIRUSTOTAL_MAX_FILE_MB * 1024 * 1024;
// VirusTotal documents no URL length limit; URLs beyond 2048 characters are legal.
const MAX_URL_LENGTH = 8192;

type VirusTotalResourceType = (typeof VIRUSTOTAL_RESOURCE_TYPES)[number];

interface AxiosError {
  response?: {
    status?: number;
    data?: {
      error?: unknown;
    };
  };
}

interface ErrorHandlerOptions {
  failOnError?: boolean;
  notFoundMessage: string;
  genericMessage: string;
}

interface ErrorResult {
  id: null;
  error: {
    status: number | undefined;
    message: string;
    details: unknown;
  };
}

const isVirusTotalUrl = (value: string): boolean => VIRUSTOTAL_URL_SCHEMA.safeParse(value).success;

const normalizeDomain = (value: string): string => value.trim().toLowerCase();

const isValidDomain = (value: string): boolean =>
  VIRUSTOTAL_DOMAIN_SCHEMA.safeParse(normalizeDomain(value)).success;

const urlOrDomainSchema = lazySchema(() =>
  z.xor([VIRUSTOTAL_URL_SCHEMA.max(MAX_URL_LENGTH), VIRUSTOTAL_DOMAIN_SCHEMA.max(253)])
);

const getVirusTotalUrlIdentifier = (urlOrId: string): string => {
  const value = urlOrId.trim();

  if (!isVirusTotalUrl(value)) {
    return encodeURIComponent(value);
  }

  return Buffer.from(value)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
};

const getVirusTotalResourcePath = (resourceType: VirusTotalResourceType, id: string): string => {
  const value = id.trim();

  switch (resourceType) {
    case 'analysis':
      return `analyses/${encodeURIComponent(value)}`;
    case 'url':
      return `urls/${getVirusTotalUrlIdentifier(value)}`;
    case 'domain':
      return `domains/${encodeURIComponent(normalizeDomain(value))}`;
    case 'ip':
      return `ip_addresses/${encodeURIComponent(value)}`;
    case 'file':
      return `files/${encodeURIComponent(value)}`;
  }
};

// VirusTotal's error body is `{ error: { code, message } }`.
const vendorMessageOf = (details: unknown): string | undefined => {
  if (!details || typeof details !== 'object') return undefined;
  const { code, message } = details as { code?: unknown; message?: unknown };
  const parts = [code, message].filter((part): part is string => typeof part === 'string');
  return parts.length > 0 ? parts.join(': ') : undefined;
};

/**
 * Returns a result when VirusTotal has no such resource (HTTP 404), unless failOnError is set.
 * Every other failure throws the HTTP error itself, so Workflows and Agent Builder see its status
 * and when to retry; its message says what failed.
 */
function handleVirusTotalError(error: unknown, options: ErrorHandlerOptions): ErrorResult {
  const response = (error as AxiosError | undefined)?.response;
  const status = response?.status;
  if (!(error instanceof Error) || status === undefined) {
    throw error;
  }
  const isNotFound = status === 404;
  const details = response?.data?.error;
  if (isNotFound && !options.failOnError) {
    return {
      id: null,
      error: { status, message: options.notFoundMessage, details },
    };
  }
  const vendorMessage = vendorMessageOf(details);
  error.message = `${isNotFound ? options.notFoundMessage : options.genericMessage} (HTTP ${status})${
    vendorMessage ? `: ${vendorMessage}` : ''
  }`;
  throw error;
}

export const VirusTotalConnector: ConnectorSpec = {
  metadata: {
    id: '.virustotal',
    displayName: 'VirusTotal',
    description: i18n.translate('connectorSpecs.virustotal.metadata.description', {
      defaultMessage: 'File scanning, URL and domain analysis, and threat intelligence lookups',
    }),
    minimumLicense: 'gold',
    supportedFeatureIds: ['workflows', 'agentBuilder'],
  },

  auth: {
    types: [
      {
        type: 'api_key_header',
        defaults: { headerField: 'x-apikey' },
        overrides: { meta: { 'x-apikey': { placeholder: 'vt-...' } } },
      },
    ],
  },

  actions: {
    scanFileHash: {
      isTool: true,
      description:
        'Look up an existing VirusTotal file report by MD5, SHA-1, or SHA-256 hash. Use this to check whether a known file is malicious without uploading it; use submitFile only when the hash is unknown to VirusTotal. Returns the file attributes and last_analysis_stats (malicious, suspicious, harmless, undetected counts).',
      scope: 'read',
      input: lazySchema(() =>
        z.object({
          hash: z.string().min(32).max(64).describe('File hash (MD5, SHA-1, or SHA-256)'),
          failOnError: z
            .boolean()
            .optional()
            .default(false)
            .describe(
              'If true, also throw when VirusTotal has no such resource (HTTP 404). If false (default), a 404 returns error details. Other API errors always throw.'
            ),
        })
      ),
      handler: async (ctx, input) => {
        const typedInput = input as { hash: string; failOnError?: boolean };
        try {
          const response = await ctx.client.get(
            `${VIRUSTOTAL_API_BASE_URL}/files/${encodeURIComponent(typedInput.hash)}`
          );
          return {
            id: response.data.data.id,
            attributes: response.data.data.attributes,
            stats: response.data.data.attributes.last_analysis_stats,
          };
        } catch (error: unknown) {
          return handleVirusTotalError(error, {
            failOnError: typedInput.failOnError,
            notFoundMessage: 'Hash not found in VirusTotal database',
            genericMessage: 'VirusTotal API request failed',
          });
        }
      },
    },

    scanUrl: {
      isTool: true,
      description:
        'Analyze a URL or domain. A bare domain returns its existing VirusTotal domain report (attributes, reputation, last_analysis_stats); an absolute http(s) URL is submitted for a fresh scan and returns the analysis ID, status, and stats. If the status is still queued, poll getAnalysisResults with the returned ID.',
      scope: 'write',
      input: lazySchema(() =>
        z.object({
          url: urlOrDomainSchema.describe('Absolute URL to scan, or bare domain to look up'),
          failOnError: z
            .boolean()
            .optional()
            .default(false)
            .describe(
              'If true, also throw when VirusTotal has no such resource (HTTP 404). If false (default), a 404 returns error details. Other API errors always throw.'
            ),
        })
      ),
      handler: async (ctx, input) => {
        const typedInput = input as { url: string; failOnError?: boolean };
        try {
          const url = typedInput.url.trim();

          if (isValidDomain(url)) {
            const response = await ctx.client.get(
              `${VIRUSTOTAL_API_BASE_URL}/domains/${encodeURIComponent(normalizeDomain(url))}`
            );
            return {
              id: response.data.data.id,
              type: response.data.data.type,
              attributes: response.data.data.attributes,
              stats: response.data.data.attributes.last_analysis_stats,
              reputation: response.data.data.attributes.reputation,
            };
          }

          const submitResponse = await ctx.client.post(
            `${VIRUSTOTAL_API_BASE_URL}/urls`,
            new URLSearchParams({ url }),
            {
              headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
              },
            }
          );
          const analysisId = submitResponse.data.data.id;
          const analysisResponse = await ctx.client.get(
            `${VIRUSTOTAL_API_BASE_URL}/analyses/${encodeURIComponent(analysisId)}`
          );
          return {
            id: analysisId,
            status: analysisResponse.data.data.attributes.status,
            stats: analysisResponse.data.data.attributes.stats,
          };
        } catch (error: unknown) {
          return handleVirusTotalError(error, {
            failOnError: typedInput.failOnError,
            notFoundMessage: 'URL not found in VirusTotal database',
            genericMessage: 'VirusTotal API request failed',
          });
        }
      },
    },

    getAnalysisResults: {
      isTool: true,
      description:
        'Retrieve a VirusTotal object by ID. Use resourceType "analysis" (default) to poll the result of a scanUrl or submitFile analysis, or "url", "domain", "ip", or "file" to fetch the stored report for that URL, domain, IP address, or file hash. Returns the object type, attributes, status, stats, and links.',
      scope: 'read',
      input: lazySchema(() =>
        z.object({
          id: z
            .string()
            .trim()
            .min(1)
            .max(MAX_URL_LENGTH)
            .describe('VirusTotal analysis ID, URL, domain, IP address, or file hash'),
          resourceType: z
            .enum(VIRUSTOTAL_RESOURCE_TYPES)
            .optional()
            .default('analysis')
            .describe('Type of VirusTotal resource to retrieve'),
          failOnError: z
            .boolean()
            .optional()
            .default(false)
            .describe(
              'If true, also throw when VirusTotal has no such resource (HTTP 404). If false (default), a 404 returns error details. Other API errors always throw.'
            ),
        })
      ),
      handler: async (ctx, input) => {
        const typedInput = input as {
          id: string;
          resourceType?: VirusTotalResourceType;
          failOnError?: boolean;
        };
        const resourceType = typedInput.resourceType ?? 'analysis';

        try {
          const response = await ctx.client.get(
            `${VIRUSTOTAL_API_BASE_URL}/${getVirusTotalResourcePath(resourceType, typedInput.id)}`
          );
          const attributes = response.data.data.attributes;
          return {
            id: response.data.data.id,
            type: response.data.data.type,
            attributes,
            status: attributes.status,
            stats: attributes.stats ?? attributes.last_analysis_stats,
            links: response.data.data.links,
          };
        } catch (error: unknown) {
          return handleVirusTotalError(error, {
            failOnError: typedInput.failOnError,
            notFoundMessage: 'VirusTotal analysis results not found',
            genericMessage: 'VirusTotal analysis results request failed',
          });
        }
      },
    },

    submitFile: {
      isTool: true,
      description: `Upload a file (base64-encoded, up to ${VIRUSTOTAL_MAX_FILE_MB} MB) to VirusTotal for scanning. Use this only when scanFileHash reports the hash as not found. Returns the analysis ID and links; pass the ID to getAnalysisResults to retrieve the verdict once the analysis completes.`,
      scope: 'write',
      input: lazySchema(() =>
        z.object({
          file: z
            .string()
            .max(Math.ceil(VIRUSTOTAL_MAX_FILE_BYTES / 3) * 4)
            .refine(
              (value) => Buffer.from(value, 'base64').byteLength <= VIRUSTOTAL_MAX_FILE_BYTES,
              { message: `File must not exceed ${VIRUSTOTAL_MAX_FILE_MB} MB once decoded` }
            )
            .describe('Base64-encoded file content'),
          filename: z.string().max(255).optional().describe('Original filename'),
          failOnError: z
            .boolean()
            .optional()
            .default(false)
            .describe(
              'If true, also throw when VirusTotal has no such resource (HTTP 404). If false (default), a 404 returns error details. Other API errors always throw.'
            ),
        })
      ),
      handler: async (ctx, input) => {
        const typedInput = input as { file: string; filename?: string; failOnError?: boolean };
        try {
          const buffer = Buffer.from(typedInput.file, 'base64');
          const formData = new FormData();
          formData.append('file', new Blob([buffer]), typedInput.filename || 'file');

          const response = await ctx.client.post(`${VIRUSTOTAL_API_BASE_URL}/files`, formData);
          return {
            id: response.data.data.id,
            type: response.data.data.type,
            links: response.data.data.links,
          };
        } catch (error: unknown) {
          return handleVirusTotalError(error, {
            failOnError: typedInput.failOnError,
            notFoundMessage: 'File submission failed',
            genericMessage: 'VirusTotal file submission failed',
          });
        }
      },
    },

    getIpReport: {
      isTool: true,
      description:
        'Get the VirusTotal reputation report for an IPv4 or IPv6 address. Use this to assess whether an IP is associated with malicious activity. Returns the IP attributes, including reputation score, country, and last_analysis_stats.',
      scope: 'read',
      input: lazySchema(() =>
        z.object({
          ip: z
            .union([z.ipv4().max(15), z.ipv6().max(45)])
            .describe('IPv4 or IPv6 address, e.g. "8.8.8.8" or "2001:4860:4860::8888"'),
          failOnError: z
            .boolean()
            .optional()
            .default(false)
            .describe(
              'If true, also throw when VirusTotal has no such resource (HTTP 404). If false (default), a 404 returns error details. Other API errors always throw.'
            ),
        })
      ),
      handler: async (ctx, input) => {
        const typedInput = input as { ip: string; failOnError?: boolean };
        try {
          const response = await ctx.client.get(
            `${VIRUSTOTAL_API_BASE_URL}/ip_addresses/${encodeURIComponent(typedInput.ip)}`
          );
          return {
            id: response.data.data.id,
            attributes: response.data.data.attributes,
            reputation: response.data.data.attributes.reputation,
            country: response.data.data.attributes.country,
          };
        } catch (error: unknown) {
          return handleVirusTotalError(error, {
            failOnError: typedInput.failOnError,
            notFoundMessage: 'IP address not found in VirusTotal database',
            genericMessage: 'VirusTotal API request failed',
          });
        }
      },
    },
  },

  test: {
    handler: async (ctx) => {
      await ctx.client.get(`${VIRUSTOTAL_API_BASE_URL}/ip_addresses/8.8.8.8`);
      return {};
    },
    description: i18n.translate('connectorSpecs.virustotal.test.description', {
      defaultMessage: 'Verifies VirusTotal API key',
    }),
    enabled: true,
  },
};
