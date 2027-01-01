/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

// =============================================================================
// Shared bounds
// =============================================================================

/** Connector safety cap on one page, not a vendor limit; Security Center documents no maximum. */
export const MAX_PAGE_SIZE = 1000;
export const MAX_START_OFFSET = 10_000_000;
/** 2100-01-01 in epoch seconds, a generic upper bound for time inputs. */
export const MAX_EPOCH_SECONDS = 4_102_444_800;
/** Highest plugin id Security Center accepts (Query page, pluginID filter). */
export const MAX_PLUGIN_ID = 8_388_607;
// Input defaults, applied in the handlers: the Workflows editor reads a zod default on a field of a refined object as required.
export const DEFAULT_START_OFFSET = 0;
export const DEFAULT_LIST_LIMIT = 50;
export const DEFAULT_SCAN_RESULTS_LIMIT = 100;
export const DEFAULT_ACCEPT_RISK_PORT = 'any';
export const DEFAULT_ACCEPT_RISK_PROTOCOL = 'any';
export const DEFAULT_ACCEPT_RISK_EXPIRES = -1;

/** Severity names and the ids Security Center filters on. */
export const SEVERITY_IDS = { info: 0, low: 1, medium: 2, high: 3, critical: 4 } as const;

const IP_FILTER_PATTERN = /^[0-9A-Fa-f.:/,\- ]+$/;
const DNS_FILTER_PATTERN = /^[A-Za-z0-9._,-]+$/;
const ID_LIST_PATTERN = /^\d+(,\d+)*$/;
const PLUGIN_LIST_PATTERN = /^\d{1,7}(-\d{1,7})?(,\d{1,7}(-\d{1,7})?)*$/;
const CVE_LIST_PATTERN = /^CVE-\d{4}-\d{4,}(,CVE-\d{4}-\d{4,})*$/i;

const pluginIdsInRange = (value: string): boolean =>
  value.split(/[,-]/).every((id) => !/^\d+$/.test(id) || Number(id) <= MAX_PLUGIN_ID);

const numericId = (maxLength: number, what: string) =>
  z
    .string()
    .trim()
    .max(maxLength)
    .regex(/^\d+$/, { message: `${what} must be digits.` });

const RepositoryIdsSchema = lazySchema(() =>
  z
    .string()
    .trim()
    .max(255)
    .regex(ID_LIST_PATTERN, { message: 'repositoryIds must be comma-separated digits.' })
    .describe('Comma-separated repository ids (from listRepositories) to search, for example 1,3.')
);

const IpFilterSchema = (maxLength: number) =>
  z.string().trim().min(1).max(maxLength).regex(IP_FILTER_PATTERN, {
    message: 'ip must be IP addresses, ranges (a-b) or CIDR blocks, separated by commas.',
  });

const DnsFilterSchema = lazySchema(() =>
  z
    .string()
    .trim()
    .min(1)
    .max(255)
    .regex(DNS_FILTER_PATTERN, { message: 'Must be DNS names separated by commas.' })
);

const pageFields = (defaultLimit: number, maxLimit = MAX_PAGE_SIZE) => ({
  limit: z
    .number()
    .int()
    .min(1)
    .max(maxLimit)
    .optional()
    .describe(`Rows per page (1 to ${maxLimit}, default ${defaultLimit}).`),
  startOffset: z
    .number()
    .int()
    .min(0)
    .max(MAX_START_OFFSET)
    .optional()
    .describe(
      'Offset of the first row (default 0). For the next page pass startOffset + returnedRecords until it reaches totalRecords.'
    ),
});

// =============================================================================
// Hosts and vulnerabilities
// =============================================================================

export const SearchAssetsInputSchema = lazySchema(() =>
  z
    .object({
      ip: IpFilterSchema(2000)
        .optional()
        .describe(
          'IP address, range (a-b), CIDR block or comma-separated list, for example 10.0.0.5.'
        ),
      hostname: DnsFilterSchema.optional().describe(
        'Host DNS name or comma-separated names, for example web01.example.com.'
      ),
      repositoryIds: RepositoryIdsSchema.optional(),
      ...pageFields(DEFAULT_LIST_LIMIT),
    })
    .strict()
    .refine((input) => input.ip !== undefined || input.hostname !== undefined, {
      message: 'Give ip or hostname.',
    })
);
export type SearchAssetsInput = z.infer<typeof SearchAssetsInputSchema>;

/**
 * About 3 KB per finding live (up to 7 KB): 20 findings keep a tool result below the agent limit
 * of about 20,000 tokens. A connector safety cap, not a vendor limit.
 */
export const DEFAULT_VULNERABILITY_PAGE = 20;
export const MAX_VULNERABILITY_PAGE = 20;

export const SearchVulnerabilitiesInputSchema = lazySchema(() =>
  z
    .object({
      cveId: z
        .string()
        .trim()
        .max(2000)
        .regex(CVE_LIST_PATTERN, { message: 'cveId must be CVE ids separated by commas.' })
        .optional()
        .describe('CVE id or comma-separated CVE ids, for example CVE-2024-3400.'),
      pluginId: z
        .string()
        .trim()
        .max(2000)
        .regex(PLUGIN_LIST_PATTERN, { message: 'pluginId must be plugin ids or ranges (a-b).' })
        .refine(pluginIdsInRange, { message: `Plugin ids are at most ${MAX_PLUGIN_ID}.` })
        .optional()
        .describe('Plugin id, range (a-b) or comma-separated list, for example 19506.'),
      ip: IpFilterSchema(2000)
        .optional()
        .describe('IP address, range (a-b), CIDR block or comma-separated list of the hosts.'),
      dnsName: DnsFilterSchema.optional().describe(
        'Host DNS name or comma-separated names of the hosts.'
      ),
      assetListId: numericId(10, 'assetListId')
        .optional()
        .describe('Asset list id (from listAssetLists) whose hosts to check.'),
      severity: z
        .array(z.enum(['info', 'low', 'medium', 'high', 'critical']))
        .min(1)
        .max(5)
        .optional()
        .describe('Severities to include, for example ["critical", "high"].'),
      exploitAvailable: z
        .boolean()
        .optional()
        .describe('true: only findings with a known exploit; false: only findings without one.'),
      includeFixed: z
        .boolean()
        .optional()
        .describe('true returns fixed (patched) findings instead of current ones.'),
      scanResultId: numericId(10, 'scanResultId')
        .optional()
        .describe('Scan result id (from launchScan or listScanResults): the findings of that run.'),
      repositoryIds: RepositoryIdsSchema.optional(),
      ...pageFields(DEFAULT_VULNERABILITY_PAGE, MAX_VULNERABILITY_PAGE),
    })
    .strict()
    .refine(
      (input) =>
        [
          input.cveId,
          input.pluginId,
          input.ip,
          input.dnsName,
          input.assetListId,
          input.scanResultId,
        ].some((value) => value !== undefined),
      { message: 'Give at least one of cveId, pluginId, ip, dnsName, assetListId, scanResultId.' }
    )
    .refine((input) => !(input.includeFixed && input.scanResultId !== undefined), {
      message: 'includeFixed and scanResultId cannot be combined.',
    })
);
export type SearchVulnerabilitiesInput = z.infer<typeof SearchVulnerabilitiesInputSchema>;

export const GetPluginInputSchema = lazySchema(() =>
  z
    .object({
      pluginId: numericId(7, 'pluginId')
        .refine(pluginIdsInRange, { message: `Plugin ids are at most ${MAX_PLUGIN_ID}.` })
        .describe('Plugin id, for example 19506.'),
    })
    .strict()
);
export type GetPluginInput = z.infer<typeof GetPluginInputSchema>;

export const EmptyInputSchema = lazySchema(() => z.object({}).strict());
export type EmptyInput = z.infer<typeof EmptyInputSchema>;

const ListScopeSchema = lazySchema(() =>
  z
    .enum(['usable', 'manageable'])
    .optional()
    .describe('Only the usable or only the manageable list; both by default.')
);

export const ListAssetListsInputSchema = lazySchema(() =>
  z.object({ scope: ListScopeSchema }).strict()
);
export type ListAssetListsInput = z.infer<typeof ListAssetListsInputSchema>;

// =============================================================================
// Scans
// =============================================================================

export const ListScansInputSchema = lazySchema(() =>
  z
    .object({
      scope: ListScopeSchema,
      name: z
        .string()
        .trim()
        .min(1)
        .max(255)
        .optional()
        .describe('Keep only scans whose name contains this text (case-insensitive).'),
    })
    .strict()
);
export type ListScansInput = z.infer<typeof ListScansInputSchema>;

export const LaunchScanInputSchema = lazySchema(() =>
  z
    .object({
      scanId: z
        .union([numericId(10, 'scanId'), z.guid().max(36)])
        .describe('Scan definition id (digits) or UUID, from listScans.'),
    })
    .strict()
);
export type LaunchScanInput = z.infer<typeof LaunchScanInputSchema>;

export const GetScanResultInputSchema = lazySchema(() =>
  z
    .object({
      scanResultId: numericId(10, 'scanResultId').describe(
        'Scan result id, from launchScan or listScanResults.'
      ),
    })
    .strict()
);
export type GetScanResultInput = z.infer<typeof GetScanResultInputSchema>;

const epochSeconds = () => z.number().int().min(0).max(MAX_EPOCH_SECONDS);

export const ListScanResultsInputSchema = lazySchema(() =>
  z
    .object({
      startTime: epochSeconds()
        .optional()
        .describe('Start of the window in epoch seconds (default: 30 days ago).'),
      endTime: epochSeconds()
        .optional()
        .describe('End of the window in epoch seconds (default: now).'),
      state: z
        .enum(['running', 'completed'])
        .optional()
        .describe('Only running or only completed runs; both by default.'),
      scanId: numericId(10, 'scanId')
        .optional()
        .describe('Keep only the runs of this scan definition (id from listScans).'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(MAX_PAGE_SIZE)
        .optional()
        .describe(`Most runs returned per list (1 to ${MAX_PAGE_SIZE}, default 100).`),
    })
    .strict()
    .refine(
      (input) =>
        input.startTime === undefined ||
        input.endTime === undefined ||
        input.endTime >= input.startTime,
      { message: 'endTime must not be before startTime.' }
    )
);
export type ListScanResultsInput = z.infer<typeof ListScanResultsInputSchema>;

// =============================================================================
// Accept-risk rules
// =============================================================================

const PORT_PATTERN = /^(any|\d{1,5})$/;
const PROTOCOL_PATTERN = /^(any|\d{1,3})$/;

export const AcceptRiskInputSchema = lazySchema(() =>
  z
    .object({
      repositoryId: numericId(10, 'repositoryId').describe(
        'Repository id (from listRepositories) the rule applies to.'
      ),
      pluginId: numericId(7, 'pluginId')
        .refine(pluginIdsInRange, { message: `Plugin ids are at most ${MAX_PLUGIN_ID}.` })
        .describe('Plugin id of the vulnerability to accept.'),
      hostType: z
        .enum(['all', 'asset', 'ip', 'uuid', 'hostUUID'])
        .describe(
          'Hosts the rule covers: all, an asset list (asset), IP addresses (ip), agent UUIDs (uuid) or host UUIDs (hostUUID).'
        ),
      hostValue: z
        .string()
        .trim()
        .min(1)
        .max(10000)
        .optional()
        .describe(
          'Asset list id for hostType asset; comma-separated IPs or UUIDs for ip, uuid and hostUUID; leave out for all.'
        ),
      port: z
        .string()
        .trim()
        .max(5)
        .regex(PORT_PATTERN, { message: 'port must be any or 1 to 65535.' })
        .refine((v) => v === 'any' || (Number(v) >= 1 && Number(v) <= 65535), {
          message: 'port must be any or 1 to 65535.',
        })
        .optional()
        .describe('Port 1 to 65535, or any (default).'),
      protocol: z
        .string()
        .trim()
        .max(3)
        .regex(PROTOCOL_PATTERN, { message: 'protocol must be any or 1 to 255.' })
        .refine((v) => v === 'any' || (Number(v) >= 1 && Number(v) <= 255), {
          message: 'protocol must be any or 1 to 255.',
        })
        .optional()
        .describe('IP protocol number (6 TCP, 17 UDP), or any (default).'),
      comments: z
        .string()
        .trim()
        .min(1)
        .max(4000)
        .describe('Justification for accepting the risk.'),
      expires: z
        .number()
        .int()
        .min(-1)
        .max(MAX_EPOCH_SECONDS)
        .optional()
        .describe('Expiry in epoch seconds; -1 (default) never expires.'),
    })
    .strict()
    .superRefine((input, ctx) => {
      if (input.hostType === 'all' && input.hostValue !== undefined) {
        ctx.addIssue({ code: 'custom', message: 'hostValue must be empty for hostType all.' });
      }
      if (input.hostType !== 'all' && input.hostValue === undefined) {
        ctx.addIssue({
          code: 'custom',
          message: `hostValue is required for hostType ${input.hostType}.`,
        });
      }
      if (
        input.hostType === 'asset' &&
        input.hostValue !== undefined &&
        !/^\d{1,10}$/.test(input.hostValue)
      ) {
        ctx.addIssue({
          code: 'custom',
          message: 'hostValue must be an asset list id for hostType asset.',
        });
      }
    })
);
export type AcceptRiskInput = z.infer<typeof AcceptRiskInputSchema>;

export const ListAcceptRiskRulesInputSchema = lazySchema(() =>
  z
    .object({
      repositoryId: numericId(10, 'repositoryId')
        .optional()
        .describe('Only rules of this repository.'),
      pluginId: numericId(7, 'pluginId').optional().describe('Only rules for this plugin.'),
      ...pageFields(DEFAULT_LIST_LIMIT),
    })
    .strict()
);
export type ListAcceptRiskRulesInput = z.infer<typeof ListAcceptRiskRulesInputSchema>;

export const DeleteAcceptRiskRuleInputSchema = lazySchema(() =>
  z
    .object({
      ruleId: numericId(10, 'ruleId').describe(
        'Accept-risk rule id, from acceptRisk or listAcceptRiskRules.'
      ),
    })
    .strict()
);
export type DeleteAcceptRiskRuleInput = z.infer<typeof DeleteAcceptRiskRuleInputSchema>;

export const ApplyAcceptRiskRulesInputSchema = lazySchema(() =>
  z
    .object({
      // Security Center reads repository 0 as all repositories.
      repositoryId: numericId(10, 'repositoryId')
        .refine((id) => Number(id) !== 0, {
          message: 'repositoryId must be one repository, not 0.',
        })
        .describe(
          'Repository id whose accept-risk rules are applied, from listAcceptRiskRules or listRepositories.'
        ),
    })
    .strict()
);
export type ApplyAcceptRiskRulesInput = z.infer<typeof ApplyAcceptRiskRulesInputSchema>;
