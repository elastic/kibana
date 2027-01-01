/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { PIVOT_TYPES, RISK_SCORE_RANGES } from './constants';

/**
 * One URL path segment: whitespace, path and query separators, percent signs and the dot
 * segments . and .. are refused.
 */
const PATH_SEGMENT_PATTERN = /^(?!\.{1,2}$)[^\s/\\?#%]+$/u;

/** A domain name; several actions send it as one URL path segment. */
const DomainSchema = lazySchema(() =>
  z.string().trim().min(1).max(253).regex(PATH_SEGMENT_PATTERN, 'Must be a single domain name')
);

/** A domain name or an IP address, sent as one URL path segment. */
const DomainOrIpSchema = lazySchema(() =>
  z
    .string()
    .trim()
    .min(1)
    .max(253)
    .regex(PATH_SEGMENT_PATTERN, 'Must be a single domain name or IP address')
);

const Ipv4Schema = lazySchema(() => z.ipv4().max(15));

/** A watchlist or monitor id from an Iris Detect list. */
const DetectIdSchema = lazySchema(() => z.string().trim().min(1).max(64));

/**
 * Iris Detect time filter: an ISO 8601 UTC timestamp without fractional seconds or offset
 * (2026-12-01T00:00:00Z), or a negative number of seconds before now (-3600), at most 5 days back.
 */
const DetectSinceSchema = lazySchema(() =>
  z.union([z.iso.datetime({ precision: 0 }).max(20), z.number().int().min(-432000).max(-1)])
);

const PageSizeSchema = lazySchema(() =>
  z
    .number()
    .int()
    .min(1)
    .max(100)
    .default(10)
    .describe(
      'Results per page, 1-100 (default 10). For more results, read the next page with position or raise pageSize.'
    )
);

const PositionSchema = lazySchema(() =>
  z
    .string()
    .trim()
    .min(1)
    .max(1024)
    .optional()
    .describe('response.position from the previous page, to read the next page.')
);

const OffsetSchema = lazySchema(() => z.number().int().min(0).max(100000));

/** Refinement: exactly one of the listed inputs is given. */
const exactlyOneOf =
  (keys: string[], action: string) => (input: Record<string, unknown>, ctx: z.RefinementCtx) => {
    if (keys.filter((key) => input[key] !== undefined).length !== 1) {
      ctx.addIssue({
        code: 'custom',
        message: `${action} needs exactly one of ${keys.join(', ')}`,
      });
    }
  };

export const IrisInvestigateInputSchema = lazySchema(() =>
  z
    .object({
      domain: DomainSchema.optional().describe('One domain to profile, for example example.com.'),
      ip: Ipv4Schema.optional().describe('IPv4 address; returns the domains that point to it.'),
      email: z
        .email()
        .max(254)
        .optional()
        .describe('Email address seen in WHOIS, DNS SOA or SSL certificate records.'),
      pageSize: PageSizeSchema,
      position: PositionSchema,
      parsedWhois: z
        .boolean()
        .optional()
        .describe('Include the parsed WHOIS record in each result.'),
    })
    .superRefine(exactlyOneOf(['domain', 'ip', 'email'], 'irisInvestigate'))
);
export type IrisInvestigateInput = z.infer<typeof IrisInvestigateInputSchema>;

export const IrisPivotInputSchema = lazySchema(() =>
  z.object({
    pivotType: z
      .enum(PIVOT_TYPES)
      .describe(
        'Attribute to pivot on: ip, email, ssl_hash, nameserver_host, nameserver_domain, nameserver_ip, registrant_org, mailserver_host or redirect_domain.'
      ),
    value: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .describe(
        'Value of that attribute: an IPv4 address for ip and nameserver_ip, an email address, a 40-character SHA-1 ssl_hash, a host or domain name, or an organization name.'
      ),
    pageSize: PageSizeSchema,
    position: PositionSchema,
  })
);
export type IrisPivotInput = z.infer<typeof IrisPivotInputSchema>;

export const EnrichDomainInputSchema = lazySchema(() =>
  z.object({
    domains: z
      .array(DomainSchema)
      .min(1)
      .max(100)
      .describe(
        'Domains to enrich, 1-100, for example ["example.com", "example.net"]. Each result is a full profile: send only the domains you need to keep the answer small.'
      ),
    parsedWhois: z
      .boolean()
      .optional()
      .describe(
        'Include the parsed WHOIS record in each result. It makes every result much larger; leave it off unless you need the registrant or contact fields.'
      ),
  })
);
export type EnrichDomainInput = z.infer<typeof EnrichDomainInputSchema>;

export const GetDomainReputationInputSchema = lazySchema(() =>
  z.object({
    domain: DomainSchema.describe(
      'Domain to score, for example example.com; a host name is scored as its domain.'
    ),
  })
);
export type GetDomainReputationInput = z.infer<typeof GetDomainReputationInputSchema>;

export const LookupWhoisInputSchema = lazySchema(() =>
  z.object({
    query: DomainOrIpSchema.describe(
      'Domain name or IP address, for example example.com or 192.0.2.10.'
    ),
  })
);
export type LookupWhoisInput = z.infer<typeof LookupWhoisInputSchema>;

export const GetReverseWhoisInputSchema = lazySchema(() =>
  z.object({
    terms: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .describe(
        'Terms to match in WHOIS records, for example an email address or organization name; join terms with | to require all.'
      ),
    exclude: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .optional()
      .describe('Terms that must not appear, separated by |.'),
    scope: z
      .enum(['current', 'historic'])
      .optional()
      .describe('current (default) searches current records; historic also searches past ones.'),
    mode: z
      .enum(['purchase', 'quote'])
      .default('quote')
      .describe(
        'quote (default) returns only the match counts and price; purchase returns the domain names.'
      ),
  })
);
export type GetReverseWhoisInput = z.infer<typeof GetReverseWhoisInputSchema>;

export const LookupWhoisHistoryInputSchema = lazySchema(() =>
  z.object({
    domain: DomainSchema.describe(
      'Domain, for example example.com; a subdomain is reduced to its registered domain.'
    ),
    limit: z
      .number()
      .int()
      .min(1)
      .max(100)
      .default(10)
      .describe(
        'Records per page, 1-100 (default 10). For more records, read the next page with offset or raise limit.'
      ),
    offset: OffsetSchema.optional().describe('Number of records to skip.'),
    sort: z
      .enum(['date_desc', 'date_asc'])
      .optional()
      .describe('date_desc (default, newest first) or date_asc.'),
    mode: z
      .enum(['list', 'count', 'check_existence'])
      .optional()
      .describe(
        'list (default) returns the records; count returns only record_count; check_existence returns only whether history exists.'
      ),
  })
);
export type LookupWhoisHistoryInput = z.infer<typeof LookupWhoisHistoryInputSchema>;

export const GetHostingHistoryInputSchema = lazySchema(() =>
  z.object({
    domain: DomainSchema.describe('Domain, for example example.com.'),
  })
);
export type GetHostingHistoryInput = z.infer<typeof GetHostingHistoryInputSchema>;

export const ReverseIpInputSchema = lazySchema(() =>
  z
    .object({
      ip: Ipv4Schema.optional().describe('IPv4 address, for example 192.0.2.10.'),
      domain: DomainSchema.optional().describe(
        'Domain; the domains sharing its IP address are returned instead.'
      ),
      limit: z
        .number()
        .int()
        .min(1)
        .max(10000)
        .default(25)
        .describe(
          'Maximum domain names returned per IP address, 1-10000 (default 25). Keep it small (100 or less) for an answer you read; large limits are for workflows that process the list.'
        ),
    })
    .superRefine(exactlyOneOf(['ip', 'domain'], 'reverseIp'))
);
export type ReverseIpInput = z.infer<typeof ReverseIpInputSchema>;

export const GetAccountInformationInputSchema = lazySchema(() => z.object({}));

export const IrisDetectListMonitorsInputSchema = lazySchema(() =>
  z.object({
    limit: z
      .number()
      .int()
      .min(1)
      .max(500)
      .default(25)
      .describe(
        'Monitors per page, 1-500 (default 25; at most 100 with includeCounts). For more monitors, read the next page with offset or raise limit.'
      ),
    offset: OffsetSchema.optional().describe('Index of the first monitor, 0-100000.'),
    includeCounts: z
      .boolean()
      .optional()
      .describe(
        'Add new, watched, changed and escalated domain counts per monitor; needs datetimeCountsSince.'
      ),
    datetimeCountsSince: DetectSinceSchema.optional().describe(
      'Start of the count window: 2026-12-01T00:00:00Z (UTC, no fractional seconds) or negative seconds such as -86400, at most 5 days back. Required with includeCounts.'
    ),
  })
);
export type IrisDetectListMonitorsInput = z.infer<typeof IrisDetectListMonitorsInputSchema>;

export const IrisDetectGetNewDomainsInputSchema = lazySchema(() =>
  z.object({
    monitorId: DetectIdSchema.optional().describe(
      'Monitor id from irisDetectListMonitors; omit for every monitor.'
    ),
    limit: z
      .number()
      .int()
      .min(1)
      .max(100)
      .default(25)
      .describe(
        'Page size, 1-100 (default 25; 1-50 with includeDomainData). For more domains, read the next page with offset or raise limit.'
      ),
    offset: OffsetSchema.optional().describe(
      'Index of the first result, 0-100000. Keep the other inputs unchanged while paging.'
    ),
    preview: z
      .boolean()
      .optional()
      .describe(
        'Return 2 results only, outside the hourly limit; DomainTools allows it for testing, not for regular use.'
      ),
    discoveredSince: DetectSinceSchema.optional().describe(
      'Only domains discovered since then: 2026-12-01T00:00:00Z (UTC, no fractional seconds) or negative seconds such as -3600, at most 5 days back.'
    ),
    includeDomainData: z
      .boolean()
      .optional()
      .describe('Add DNS and WHOIS details; the page size is then at most 50.'),
    riskScoreRanges: z
      .array(z.enum(RISK_SCORE_RANGES))
      .min(1)
      .max(5)
      .optional()
      .describe('Risk score bands to include: 0-0, 1-39, 40-69, 70-99, 100-100.'),
  })
);
export type IrisDetectGetNewDomainsInput = z.infer<typeof IrisDetectGetNewDomainsInputSchema>;

export const IrisDetectGetBlocklistDomainsInputSchema = lazySchema(() =>
  z.object({
    monitorId: DetectIdSchema.optional().describe(
      'Monitor id from irisDetectListMonitors; omit for every monitor.'
    ),
    limit: z
      .number()
      .int()
      .min(1)
      .max(100)
      .default(25)
      .describe(
        'Page size, 1-100 (default 25). For more domains, read the next page with offset or raise limit.'
      ),
    offset: OffsetSchema.optional().describe(
      'Index of the first result, 0-100000. Keep the other inputs unchanged while paging.'
    ),
    preview: z
      .boolean()
      .optional()
      .describe(
        'Return 2 results only, outside the hourly limit; DomainTools allows it for testing, not for regular use.'
      ),
    escalatedSince: DetectSinceSchema.optional().describe(
      'Only domains escalated since then: 2026-12-01T00:00:00Z (UTC, no fractional seconds) or negative seconds such as -3600, at most 5 days back.'
    ),
    escalationType: z
      .enum(['blocked', 'google_safe'])
      .default('blocked')
      .describe('blocked (default) or google_safe (domains escalated to Google Web Risk).'),
  })
);
export type IrisDetectGetBlocklistDomainsInput = z.infer<
  typeof IrisDetectGetBlocklistDomainsInputSchema
>;

const watchlistDomainIds = (max: number) =>
  z
    .array(DetectIdSchema)
    .min(1)
    .max(max)
    .describe(
      `Detected-domain ids (watchlist_domains[].id) from irisDetectGetNewDomains, 1-${max} per call.`
    );

export const IrisDetectEscalateDomainsInputSchema = lazySchema(() =>
  z.object({ watchlistDomainIds: watchlistDomainIds(10) }).strict()
);
export type IrisDetectEscalateDomainsInput = z.infer<typeof IrisDetectEscalateDomainsInputSchema>;

export const IrisDetectBlocklistDomainsInputSchema = lazySchema(() =>
  z.object({ watchlistDomainIds: watchlistDomainIds(100) }).strict()
);
export type IrisDetectBlocklistDomainsInput = z.infer<typeof IrisDetectBlocklistDomainsInputSchema>;

export const IrisDetectIgnoreDomainsInputSchema = lazySchema(() =>
  z
    .object({
      watchlistDomainIds: watchlistDomainIds(100),
      state: z
        .enum(['ignored', 'watched'])
        .default('ignored')
        .describe(
          'ignored (default) dismisses the domains; watched moves them to Watched and restores an ignored domain.'
        ),
    })
    .strict()
);
export type IrisDetectIgnoreDomainsInput = z.infer<typeof IrisDetectIgnoreDomainsInputSchema>;
