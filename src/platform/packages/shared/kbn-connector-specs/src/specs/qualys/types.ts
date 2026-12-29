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
  DEFAULT_CONTENT_CHARS,
  DEFAULT_RESULT_ROWS,
  DIGITS_PATTERN,
  ID_LIST_PATTERN,
  IP_CIDR_LIST_PATTERN,
  IP_LIST_PATTERN,
  MAX_CONTENT_CHARS,
  MAX_RESULT_ROWS,
  SCAN_REF_PATTERN,
} from './constants';

const idList = (max: number) =>
  z.string().trim().min(1).max(max).regex(ID_LIST_PATTERN, 'Use digits or ranges, comma separated');
const ipList = (max = 2000) =>
  z.string().trim().min(1).max(max).regex(IP_LIST_PATTERN, 'Use IP addresses or ranges');
const digits = () => z.string().trim().min(1).max(20).regex(DIGITS_PATTERN, 'Use digits only');
const scanRef = () =>
  z.string().trim().min(1).max(64).regex(SCAN_REF_PATTERN, 'Use a scan reference: scan/123.456');
const text = (max: number) => z.string().trim().min(1).max(max);
const maxChars = () =>
  z
    .number()
    .int()
    .min(1000)
    .max(MAX_CONTENT_CHARS)
    .default(DEFAULT_CONTENT_CHARS)
    .describe(
      `Text formats (csv, xml): most characters to return, 1000-${MAX_CONTENT_CHARS} (default ${DEFAULT_CONTENT_CHARS}); truncated tells when the text was cut`
    );
const pageSize = () => z.number().int().min(1).max(1000).default(100);
/** Qualys takes a date or a UTC date-time without fractions: 2026-01-31 or 2026-01-31T10:00:00Z. */
const qualysTime = () => z.union([z.iso.date().max(10), z.iso.datetime({ precision: 0 }).max(20)]);

const atLeastOne =
  <T extends Record<string, unknown>>(keys: Array<keyof T>) =>
  (value: T) =>
    keys.some((k) => value[k] !== undefined);

export const ListHostDetectionsInputSchema = lazySchema(() =>
  z.object({
    ips: ipList().optional().describe('IP addresses or ranges, comma separated'),
    agIds: idList(500).optional().describe('Asset group IDs or ranges, comma separated'),
    tagSetInclude: text(500).optional().describe('Asset tags to include, comma separated'),
    tagSetBy: z
      .enum(['id', 'name'])
      .optional()
      .describe('Whether tagSetInclude holds tag IDs (default) or names'),
    qids: idList(1000).optional().describe('QIDs or ranges, comma separated, e.g. 68518-68522'),
    status: z
      .array(z.enum(['New', 'Active', 'Re-Opened', 'Fixed']))
      .min(1)
      .max(4)
      .optional()
      .describe('Detection statuses; Qualys default New, Active, Re-Opened'),
    severities: z
      .string()
      .trim()
      .min(1)
      .max(20)
      .regex(/^[1-5](-[1-5])?(,[1-5](-[1-5])?)*$/, 'Use levels 1 to 5 or ranges')
      .optional()
      .describe('Severity levels 1-5 or ranges, comma separated, e.g. 4-5'),
    showQds: z.boolean().optional().describe('Add the Qualys Detection Score to each detection'),
    idMin: digits().optional().describe('Smallest host ID; pass nextIdMin for the next page'),
    truncationLimit: pageSize().describe('Hosts per page, 1-1000 (default 100)'),
  })
);
export type ListHostDetectionsInput = z.infer<typeof ListHostDetectionsInputSchema>;

export const ListVulnerabilitiesInputSchema = lazySchema(() =>
  z
    .object({
      ids: idList(1000).optional().describe('QIDs or ranges, comma separated'),
      details: z
        .enum(['Basic', 'All', 'None'])
        .default('Basic')
        .describe(
          'Basic (default, includes diagnosis and solution), All (every detail) or None (QIDs only)'
        ),
      idMin: digits().optional().describe('Smallest QID'),
      idMax: digits().optional().describe('Largest QID'),
    })
    .refine(atLeastOne(['ids', 'idMin', 'idMax']), {
      message: 'Give ids, idMin or idMax',
    })
);
export type ListVulnerabilitiesInput = z.infer<typeof ListVulnerabilitiesInputSchema>;

export const LaunchScanInputSchema = lazySchema(() =>
  z
    .object({
      scanTitle: text(2000).optional().describe('Scan title'),
      ip: ipList().optional().describe('Target IP addresses or ranges, comma separated'),
      assetGroupIds: z
        .string()
        .trim()
        .min(1)
        .max(500)
        .regex(/^\d+(,\d+)*$/, 'Use asset group IDs, comma separated')
        .optional()
        .describe('Target asset group IDs, comma separated'),
      optionId: digits().optional().describe('Option profile ID'),
      optionTitle: text(200).optional().describe('Option profile title'),
      scannerName: text(200).optional().describe('Scanner appliance names, comma separated'),
      priority: z.number().int().min(0).max(9).optional().describe('Priority 0 (none) to 9'),
    })
    .strict()
    .refine(atLeastOne(['ip', 'assetGroupIds']), { message: 'Give ip or assetGroupIds' })
    .refine((v) => (v.optionId === undefined) !== (v.optionTitle === undefined), {
      message: 'Give exactly one of optionId or optionTitle',
    })
);
export type LaunchScanInput = z.infer<typeof LaunchScanInputSchema>;

const SCAN_STATES = ['Running', 'Paused', 'Canceled', 'Finished', 'Error', 'Queued', 'Loading'];

export const ListScansInputSchema = lazySchema(() =>
  z.object({
    scanRef: scanRef().optional().describe('One scan reference, e.g. scan/1712345678.12345'),
    state: z
      .array(z.enum(SCAN_STATES as [string, ...string[]]))
      .min(1)
      .max(7)
      .optional()
      .describe('Scan states'),
    target: text(500).optional().describe('Scans whose target includes these IPs or ranges'),
    launchedAfterDatetime: qualysTime()
      .optional()
      .describe('Launched after, UTC: 2026-01-31 or 2026-01-31T10:00:00Z'),
    launchedBeforeDatetime: qualysTime().optional().describe('Launched before, UTC'),
    showLast: z.boolean().optional().describe('Only the most recent scan'),
  })
);
export type ListScansInput = z.infer<typeof ListScansInputSchema>;

export const GetScanResultsInputSchema = lazySchema(() =>
  z.object({
    scanRef: scanRef().describe('Scan reference, e.g. scan/1712345678.12345'),
    ips: ipList().optional().describe('Only results for these IP addresses'),
    mode: z.enum(['brief', 'extended']).default('brief').describe('Result detail'),
    outputFormat: z
      .enum(['json', 'json_extended', 'csv', 'csv_extended'])
      .default('json')
      .describe('json (default) returns rows; csv returns text'),
    maxRows: z
      .number()
      .int()
      .min(1)
      .max(MAX_RESULT_ROWS)
      .default(DEFAULT_RESULT_ROWS)
      .describe(
        `json formats: most rows to return, 1-${MAX_RESULT_ROWS} (default ${DEFAULT_RESULT_ROWS}); truncated tells when more exist`
      ),
    maxChars: maxChars(),
  })
);
export type GetScanResultsInput = z.infer<typeof GetScanResultsInputSchema>;

export const CancelScanInputSchema = lazySchema(() =>
  z.object({ scanRef: scanRef().describe('Scan reference to cancel') }).strict()
);
export type CancelScanInput = z.infer<typeof CancelScanInputSchema>;

const TICKET_STATES = ['OPEN', 'RESOLVED', 'CLOSED', 'IGNORED'] as const;

export const ListRemediationTicketsInputSchema = lazySchema(() =>
  z
    .object({
      ticketNumbers: idList(500).optional().describe('Ticket numbers or ranges, comma separated'),
      states: z.array(z.enum(TICKET_STATES)).min(1).max(4).optional().describe('Ticket states'),
      ticketAssignee: text(100).optional().describe('Login of the assignee'),
      qids: idList(200)
        .refine((v) => v.split(',').length <= 10, 'Give at most 10 QIDs or ranges')
        .optional()
        .describe('At most 10 QIDs or ranges, comma separated'),
      ips: ipList().optional().describe('Tickets for these IP addresses'),
      sinceTicketNumber: digits()
        .optional()
        .describe('Tickets with this number or higher; pass nextSinceTicketNumber'),
      modifiedSinceDatetime: qualysTime().optional().describe('Modified since, UTC'),
    })
    .refine(
      atLeastOne([
        'ticketNumbers',
        'states',
        'ticketAssignee',
        'qids',
        'ips',
        'sinceTicketNumber',
        'modifiedSinceDatetime',
      ]),
      { message: 'Give at least one filter' }
    )
);
export type ListRemediationTicketsInput = z.infer<typeof ListRemediationTicketsInputSchema>;

export const EditRemediationTicketInputSchema = lazySchema(() =>
  z
    .object({
      ticketNumbers: idList(500).describe('Ticket numbers or ranges, comma separated'),
      changeState: z.enum(['OPEN', 'RESOLVED', 'IGNORED']).optional().describe('New state'),
      changeAssignee: text(100).optional().describe('Login of the new assignee'),
      addComment: z
        .string()
        .trim()
        .min(1)
        .max(2000)
        .regex(/^[\x20-\x7E\t\r\n]*$/, 'Use ASCII characters only')
        .optional()
        .describe('Comment to add (ASCII)'),
      reopenIgnoredDays: z
        .number()
        .int()
        .min(1)
        .max(730)
        .optional()
        .describe('Days until an ignored ticket reopens; only with changeState IGNORED'),
    })
    .strict()
    .refine(atLeastOne(['changeState', 'changeAssignee', 'addComment']), {
      message: 'Give changeState, changeAssignee or addComment',
    })
    .refine((v) => v.reopenIgnoredDays === undefined || v.changeState === 'IGNORED', {
      message: 'reopenIgnoredDays needs changeState IGNORED',
    })
);
export type EditRemediationTicketInput = z.infer<typeof EditRemediationTicketInputSchema>;

export const LaunchReportInputSchema = lazySchema(() =>
  z
    .object({
      templateId: digits().describe('Report template ID (account specific)'),
      outputFormat: z
        .enum(['pdf', 'html', 'xml', 'csv', 'docx', 'online'])
        .describe('Report format; only csv and xml can be fetched with fetchReport'),
      reportType: z
        .enum(['Map', 'Scan', 'Remediation', 'Compliance', 'Policy'])
        .optional()
        .describe('Template type; leave empty for patch templates'),
      reportTitle: text(128).optional().describe('Report title'),
      ips: ipList().optional().describe('Target IP addresses for host-based templates'),
      assetGroupIds: z
        .string()
        .trim()
        .min(1)
        .max(500)
        .regex(/^\d+(,\d+)*$/, 'Use asset group IDs, comma separated')
        .optional()
        .describe('Target asset group IDs, comma separated'),
      reportRefs: z
        .string()
        .trim()
        .min(1)
        .max(500)
        .regex(/^(scan|map)\/[\d.]+(,(scan|map)\/[\d.]+)*$/, 'Use scan or map references')
        .optional()
        .describe('Scan or map references for scan-based templates, comma separated'),
    })
    .strict()
);
export type LaunchReportInput = z.infer<typeof LaunchReportInputSchema>;

export const ListReportsInputSchema = lazySchema(() =>
  z.object({
    id: digits().optional().describe('One report ID'),
    state: z
      .enum(['Running', 'Finished', 'Submitted', 'Canceled', 'Errors'])
      .optional()
      .describe('Report state'),
    userLogin: text(100).optional().describe('Login of the user who launched the reports'),
    expiresBeforeDatetime: qualysTime().optional().describe('Expires before, UTC'),
  })
);
export type ListReportsInput = z.infer<typeof ListReportsInputSchema>;

export const FetchReportInputSchema = lazySchema(() =>
  z.object({ id: digits().describe('Report ID'), maxChars: maxChars() })
);
export type FetchReportInput = z.infer<typeof FetchReportInputSchema>;

export const ListAssetHostsInputSchema = lazySchema(() =>
  z.object({
    ips: ipList().optional().describe('IP addresses or ranges, comma separated'),
    agIds: idList(500).optional().describe('Asset group IDs or ranges, comma separated'),
    ids: idList(1000).optional().describe('Host IDs or ranges, comma separated'),
    details: z
      .enum(['Basic', 'Basic/AGs', 'All', 'All/AGs', 'None'])
      .default('Basic')
      .describe('Detail level; /AGs adds asset group IDs'),
    showTags: z.boolean().default(true).describe('Add asset tags (default true)'),
    idMin: digits().optional().describe('Smallest host ID; pass nextIdMin for the next page'),
    truncationLimit: pageSize().describe('Hosts per page, 1-1000 (default 100)'),
  })
);
export type ListAssetHostsInput = z.infer<typeof ListAssetHostsInputSchema>;

export const ListAssetGroupsInputSchema = lazySchema(() =>
  z.object({
    ids: idList(500).optional().describe('Asset group IDs or ranges, comma separated'),
    title: text(200).optional().describe('Exact asset group title'),
    idMin: digits().optional().describe('Smallest group ID; pass nextIdMin for the next page'),
    truncationLimit: pageSize().describe('Groups per page, 1-1000 (default 100)'),
  })
);
export type ListAssetGroupsInput = z.infer<typeof ListAssetGroupsInputSchema>;

export const AddAssetInputSchema = lazySchema(() =>
  z
    .object({
      ips: z
        .string()
        .trim()
        .min(1)
        .max(2000)
        .regex(IP_CIDR_LIST_PATTERN, 'Use IP addresses, ranges or CIDR blocks')
        .describe('IP addresses, ranges or CIDR blocks, comma separated'),
      enableVm: z.boolean().default(true).describe('Add to Vulnerability Management (default)'),
      enablePc: z.boolean().default(false).describe('Also add to Policy Compliance'),
      comment: text(500).optional().describe('Comment stored with the IPs'),
      assetGroupTitle: text(200)
        .optional()
        .describe('Asset group to add the IPs to; required for a Unit Manager'),
    })
    .strict()
    .refine((v) => v.enableVm || v.enablePc, { message: 'enableVm or enablePc must be true' })
);
export type AddAssetInput = z.infer<typeof AddAssetInputSchema>;
