/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import {
  COMMUNITIES,
  HISTORICAL_WINDOW_DAYS,
  MAX_BASE64_LENGTH,
  MAX_YARA_LENGTH,
  SANDBOX_ARCHIVE_TYPES,
  SCAN_ARCHIVE_TYPES,
  SCAN_CONFIGS,
} from './constants';

// ---- shared fields ----

// PolySwarm documents no limits for its inputs: the maximums here are limits of this connector.

const text = (max: number, description: string) =>
  z.string().trim().min(1).max(max).describe(description);

const hash = () =>
  z
    .string()
    .trim()
    .max(64)
    .regex(/^([A-Fa-f0-9]{32}|[A-Fa-f0-9]{40}|[A-Fa-f0-9]{64})$/, {
      message: 'hash must be a sha256 (64 hex), sha1 (40 hex) or md5 (32 hex) value',
    })
    .describe('sha256 (64 hex), sha1 (40 hex) or md5 (32 hex) of the file');

const digits = (description: string) =>
  z
    .string()
    .trim()
    .max(20)
    .regex(/^[0-9]+$/, { message: 'must contain digits only' })
    .describe(description);

const community = () =>
  z
    .enum(COMMUNITIES)
    .optional()
    .describe(
      'PolySwarm community: default (public) or private. Empty uses the connector setting. Only private keeps a submission from the wider PolySwarm community.'
    );

const url = (description: string) => z.url().max(2048).describe(description);

const scanConfig = () =>
  z
    .enum(SCAN_CONFIGS)
    .optional()
    .describe('How long the engines get: default, more-time or most-time.');

const limit = () =>
  z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe('Page size, 1 to 100; when not set the connector asks for 25.');

const offset = () =>
  z
    .string()
    .max(2048)
    .optional()
    .describe('The offset returned by the previous page, passed back unchanged.');

const polyscoreBounds = () => ({
  polyscoreLower: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe('Lowest PolyScore of the results, 0 to 1.'),
  polyscoreUpper: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe('Highest PolyScore of the results, 0 to 1.'),
});

const fileContent = () => ({
  fileName: text(255, 'File name shown in PolySwarm.'),
  contentBase64: z
    .base64({ message: 'contentBase64 must be standard padded base64' })
    .min(1, { message: 'contentBase64 is empty' })
    .max(MAX_BASE64_LENGTH, {
      message:
        'contentBase64 is longer than 10485760 characters (a file of about 7.5 MB), the default workflow step limit',
    })
    .describe('File content as standard padded base64; at most about 7.5 MB of file.'),
  archivePassword: z
    .string()
    .min(1)
    .max(256)
    .optional()
    .describe(
      'Password of the archive or PDF (an Elastic Defend quarantine zip uses its own password). Only with archiveType; not returned in the result.'
    ),
});

const passwordNeedsArchiveType = (
  value: { archiveType?: string; archivePassword?: string },
  refinement: z.RefinementCtx
) => {
  if (value.archivePassword !== undefined && value.archiveType === undefined) {
    refinement.addIssue({
      code: 'custom',
      path: ['archivePassword'],
      message: 'archivePassword is accepted only together with archiveType',
    });
  }
};

// ---- account and lookups ----

export const EmptyInputSchema = lazySchema(() => z.object({}));

export const HashLookupInputSchema = lazySchema(() =>
  z.object({ hash: hash(), community: community() })
);
export type HashLookupInput = z.infer<typeof HashLookupInputSchema>;

export const SearchUrlInputSchema = lazySchema(() =>
  z.object({
    url: url('URL to look up, plain (refanged), for example https://example.com/path'),
    community: community(),
  })
);
export type SearchUrlInput = z.infer<typeof SearchUrlInputSchema>;

export const SearchIocInputSchema = lazySchema(() =>
  z
    .object({
      ip: z
        .union([z.ipv4().max(15), z.ipv6().max(45)])
        .optional()
        .describe('IPv4 or IPv6 address, plain'),
      domain: text(253, 'Domain name, plain (refanged), for example example.com').optional(),
      imphash: z
        .string()
        .trim()
        .max(32)
        .regex(/^[A-Fa-f0-9]{32}$/, { message: 'imphash must be 32 hex characters' })
        .optional()
        .describe('Import hash (32 hex)'),
      ttp: z
        .string()
        .trim()
        .max(9)
        .regex(/^T[0-9]{4}(\.[0-9]{3})?$/, { message: 'ttp must look like T1059 or T1059.001' })
        .optional()
        .describe('MITRE ATT&CK technique id, for example T1059 or T1059.001'),
      withArtifacts: z
        .boolean()
        .optional()
        .describe('true returns artifact records (scan summary, family) instead of sha256 values'),
      limit: limit(),
      offset: offset(),
      community: community(),
    })
    .refine((v) => [v.ip, v.domain, v.imphash, v.ttp].some((x) => x !== undefined), {
      message: 'Give at least one of ip, domain, imphash or ttp',
    })
);
export type SearchIocInput = z.infer<typeof SearchIocInputSchema>;

export const SearchMetadataInputSchema = lazySchema(() =>
  z.object({
    query: text(
      4096,
      'Metadata query in Elasticsearch query string syntax, for example polyunite.malware_family:Emotet. Field names are case-sensitive.'
    ),
    include: text(128, 'Field to include in each record').optional(),
    exclude: text(128, 'Field to leave out of each record').optional(),
    limit: limit(),
    offset: offset(),
  })
);
export type SearchMetadataInput = z.infer<typeof SearchMetadataInputSchema>;

// ---- scans ----

export const ScanFileInputSchema = lazySchema(() =>
  z
    .strictObject({
      ...fileContent(),
      archiveType: z
        .enum(SCAN_ARCHIVE_TYPES)
        .optional()
        .describe('Set for a single-file zip or 7zip archive, or a protected PDF: zip, 7zip, pdf'),
      scanConfig: scanConfig(),
      community: community(),
    })
    .superRefine(passwordNeedsArchiveType)
);
export type ScanFileInput = z.infer<typeof ScanFileInputSchema>;

export const ScanUrlInputSchema = lazySchema(() =>
  z.strictObject({
    url: url('URL to scan, plain (refanged)'),
    scanConfig: scanConfig(),
    community: community(),
  })
);
export type ScanUrlInput = z.infer<typeof ScanUrlInputSchema>;

export const GetScanResultInputSchema = lazySchema(() =>
  z.object({
    scanId: digits('Scan id from scanFile, scanUrl, rescanHash or rescanById'),
    community: community(),
  })
);
export type GetScanResultInput = z.infer<typeof GetScanResultInputSchema>;

export const RescanHashInputSchema = lazySchema(() =>
  z.strictObject({ hash: hash(), scanConfig: scanConfig(), community: community() })
);
export type RescanHashInput = z.infer<typeof RescanHashInputSchema>;

export const RescanByIdInputSchema = lazySchema(() =>
  z.strictObject({
    scanId: digits('Scan id of an earlier file or URL scan'),
    scanConfig: scanConfig(),
    community: community(),
  })
);
export type RescanByIdInput = z.infer<typeof RescanByIdInputSchema>;

// ---- hunting ----

const rulesetId = () => digits('Ruleset id');

export const CreateRulesetInputSchema = lazySchema(() =>
  z.strictObject({
    name: text(255, 'Ruleset name'),
    yara: text(MAX_YARA_LENGTH, 'YARA rules text'),
    description: text(2000, 'Ruleset description').optional(),
  })
);
export type CreateRulesetInput = z.infer<typeof CreateRulesetInputSchema>;

export const RulesetIdInputSchema = lazySchema(() => z.strictObject({ rulesetId: rulesetId() }));
export type RulesetIdInput = z.infer<typeof RulesetIdInputSchema>;

export const GetRulesetInputSchema = lazySchema(() => z.object({ rulesetId: rulesetId() }));
export type GetRulesetInput = z.infer<typeof GetRulesetInputSchema>;

export const ListRulesetsInputSchema = lazySchema(() =>
  z.object({
    name: text(255, 'Part of the ruleset name (case-insensitive)').optional(),
    status: z
      .enum(['active'])
      .optional()
      .describe('active: only rulesets with a running live hunt'),
    favoritesOnly: z.boolean().optional().describe('true: only favorite rulesets'),
    limit: limit(),
    offset: offset(),
  })
);
export type ListRulesetsInput = z.infer<typeof ListRulesetsInputSchema>;

export const UpdateRulesetInputSchema = lazySchema(() =>
  z
    .strictObject({
      rulesetId: rulesetId(),
      name: text(255, 'New name').optional(),
      yara: text(MAX_YARA_LENGTH, 'New YARA rules text').optional(),
      description: text(2000, 'New description').optional(),
    })
    .refine((v) => [v.name, v.yara, v.description].some((x) => x !== undefined), {
      message: 'Give at least one of name, yara or description',
    })
);
export type UpdateRulesetInput = z.infer<typeof UpdateRulesetInputSchema>;

export const GetLiveHuntResultsInputSchema = lazySchema(() =>
  z.object({
    liveHuntId: digits('livescan_id of one live hunt').optional(),
    since: z
      .number()
      .int()
      .min(0)
      .max(31_536_000)
      .optional()
      .describe(
        'Seconds back from now, at most 31536000 (365 days); 0 or empty returns all retained results'
      ),
    family: text(128, 'Malware family').optional(),
    limit: limit(),
    offset: offset(),
  })
);
export type GetLiveHuntResultsInput = z.infer<typeof GetLiveHuntResultsInputSchema>;

export const DeleteLiveFeedInputSchema = lazySchema(() =>
  z.strictObject({
    resultIds: z
      .array(digits('Result id'))
      .min(1)
      .max(100)
      .describe('id values of rows from getLiveHuntResults, at most 100'),
  })
);
export type DeleteLiveFeedInput = z.infer<typeof DeleteLiveFeedInputSchema>;

export const StartHistoricalHuntInputSchema = lazySchema(() =>
  z.strictObject({
    rulesetId: rulesetId(),
    windowDays: z
      .enum(HISTORICAL_WINDOW_DAYS)
      .optional()
      .describe('Days back to search: 30, 60, 90 or 180; empty uses the plan maximum'),
  })
);
export type StartHistoricalHuntInput = z.infer<typeof StartHistoricalHuntInputSchema>;

export const GetHistoricalHuntInputSchema = lazySchema(() =>
  z.object({ huntId: digits('Historical hunt id') })
);
export type GetHistoricalHuntInput = z.infer<typeof GetHistoricalHuntInputSchema>;

export const GetHistoricalHuntResultsInputSchema = lazySchema(() =>
  z.object({
    huntId: digits('Historical hunt id'),
    ruleName: text(128, 'Name of one rule of the ruleset').optional(),
    family: text(128, 'Malware family').optional(),
    ...polyscoreBounds(),
    limit: limit(),
    offset: offset(),
  })
);
export type GetHistoricalHuntResultsInput = z.infer<typeof GetHistoricalHuntResultsInputSchema>;

// ---- sandbox ----

const providerSlug = () =>
  text(
    128,
    'Sandbox provider slug from listSandboxProviders, for example cape or polyswarm-sandbox'
  );
const vmSlug = () => text(128, 'Virtual machine slug of that provider from listSandboxProviders');

export const SandboxFileInputSchema = lazySchema(() =>
  z
    .strictObject({
      ...fileContent(),
      archiveType: z
        .enum(SANDBOX_ARCHIVE_TYPES)
        .optional()
        .describe('Set for a single-file zip archive or a protected PDF: zip, pdf'),
      providerSlug: providerSlug(),
      vmSlug: vmSlug(),
      community: community(),
    })
    .superRefine(passwordNeedsArchiveType)
);
export type SandboxFileInput = z.infer<typeof SandboxFileInputSchema>;

export const SandboxUrlInputSchema = lazySchema(() =>
  z.strictObject({
    url: url('URL to detonate, plain (refanged)'),
    providerSlug: providerSlug(),
    vmSlug: vmSlug(),
    browser: z.enum(['edge']).optional().describe('Browser for the URL: edge'),
    community: community(),
  })
);
export type SandboxUrlInput = z.infer<typeof SandboxUrlInputSchema>;

export const SandboxArtifactInputSchema = lazySchema(() =>
  z.strictObject({
    artifactId: digits(
      'Id of an artifact PolySwarm already holds (the id of a record returned by searchHash)'
    ),
    providerSlug: providerSlug(),
    vmSlug: vmSlug().optional(),
    networkEnabled: z
      .boolean()
      .optional()
      .describe('Internet access in the VM; empty uses the PolySwarm default'),
    community: community(),
  })
);
export type SandboxArtifactInput = z.infer<typeof SandboxArtifactInputSchema>;

export const SandboxTaskStatusInputSchema = lazySchema(() =>
  z.object({
    sandboxTaskId: digits('Sandbox task id from sandboxFile, sandboxUrl or sandboxArtifact'),
    community: community(),
  })
);
export type SandboxTaskStatusInput = z.infer<typeof SandboxTaskStatusInputSchema>;

export const SandboxTaskLatestInputSchema = lazySchema(() =>
  z.object({
    sha256: z
      .string()
      .trim()
      .max(64)
      .regex(/^[A-Fa-f0-9]{64}$/, { message: 'sha256 must be 64 hex characters' })
      .describe('sha256 of the sample (64 hex)'),
    sandbox: text(128, 'Sandbox provider slug, for example cape or polyswarm-sandbox'),
    community: community(),
  })
);
export type SandboxTaskLatestInput = z.infer<typeof SandboxTaskLatestInputSchema>;
