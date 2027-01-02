/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

export const JOB_KINDS = ['processes', 'file', 'indicator'] as const;
export type JobKind = (typeof JOB_KINDS)[number];

export const TELEMETRY_KINDS = [
  'processes',
  'network',
  'dns',
  'event_logs',
  'windows_authentications',
  'linux_authentications',
  'macos_authentications',
] as const;
export type TelemetryKind = (typeof TELEMETRY_KINDS)[number];

// The bounds on `limit`, `types`, `threatIds`, `indicators`, `comment` and `description` are ours:
// no limit of the manager is known, so those of the lists are above a realistic request. `limit`
// stops at 100 because Kibana refuses a response of more than 1 MB by default.
const MAX_LIMIT = 100;
const MAX_LIST_ITEMS = 1000;
const MAX_OFFSET = 1_000_000;

const ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const ALERT_TYPE_PATTERN = /^\w+$/;

const id = (description: string) =>
  z
    .string()
    .regex(ID_PATTERN, {
      message: 'Use letters, digits, hyphens and underscores only.',
    })
    .max(64)
    .describe(description);

const agentId = () =>
  id('ID of the endpoint, not its host name: id in searchEndpoints, or agent.agentid in an alert.');
const jobId = () => id('ID of the job, as returned by the action that started it.');

const threatId = () => z.number().int().min(1);

// A YAML block whose template finds nothing gives a line break, so a blank text is refused.
const text = (max: number, message = 'Give some text.') =>
  z.string().regex(/\S/, { message }).max(max);
const name = (description: string) =>
  text(255, 'Give some text, or leave this field out.').describe(description);

const date = (description: string) =>
  z.iso
    .datetime({
      offset: true,
      message: 'Use an ISO 8601 date and time with a time zone, for example 2026-01-31T09:00:00Z.',
    })
    .max(40)
    .describe(`${description} ISO 8601 with a time zone, for example 2026-01-31T09:00:00Z.`);

const page = () => ({
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_LIMIT)
    .default(20)
    .describe('Number of rows to return, 1 to 100 (default 20).'),
  offset: z
    .number()
    .int()
    .min(0)
    .max(MAX_OFFSET)
    .default(0)
    .describe('Number of rows to skip (default 0).'),
});

const ALERT_STATUSES = [
  'new',
  'probable_false_positive',
  'false_positive',
  'investigating',
  'closed',
] as const;

const THREAT_STATUSES = ['new', 'investigating', 'false_positive', 'closed'] as const;

const SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;

// Agent Builder shows an agent the description of each top-level input, not the values it accepts,
// so the descriptions list them.
const severities = () =>
  z
    .array(z.enum(SEVERITIES))
    .min(1)
    .max(4)
    .describe(`Keep any of these severities: ${SEVERITIES.join(', ')}.`);

const threatStatuses = () =>
  z
    .array(z.enum(THREAT_STATUSES))
    .min(1)
    .max(4)
    .describe(`Keep any of these statuses: ${THREAT_STATUSES.join(', ')}.`);

const INDICATOR_TYPE_MEANINGS =
  'filename (an exact file name), filepath (an exact file path), regex (a regular expression on the file path, to match part of it), hash (the MD5, SHA-1 or SHA-256 of a file), registry (a regular expression on a registry key or value)';

// A truncated hash matches no file, which would read as "not on this endpoint".
const HASH_PATTERN = /^(?:[0-9a-f]{32}|[0-9a-f]{40}|[0-9a-f]{64})$/i;
const hasWholeHash = ({ type, value }: { type: string; value: string }) =>
  type !== 'hash' || HASH_PATTERN.test(value);
const WHOLE_HASH = {
  message: 'Give a whole MD5, SHA-1 or SHA-256 hash: 32, 40 or 64 hexadecimal characters.',
  path: ['value'],
};

export const SearchEndpointsInputSchema = lazySchema(() =>
  z
    .object({
      hostname: name('Host name of the endpoint.').optional(),
      ipAddress: z
        .union([z.ipv4().max(15), z.ipv6().max(45)], {
          message: 'Use an IPv4 or IPv6 address.',
        })
        .describe('IPv4 or IPv6 address of the endpoint.')
        .optional(),
      threatId: threatId()
        .describe('Keep the endpoints of this threat: id in listThreats.')
        .optional(),
      ...page(),
    })
    .strict()
);
export type SearchEndpointsInput = z.infer<typeof SearchEndpointsInputSchema>;

export const AgentInputSchema = lazySchema(() => z.object({ agentId: agentId() }).strict());
export type AgentInput = z.infer<typeof AgentInputSchema>;

export const GroupInputSchema = lazySchema(() =>
  z
    .object({ groupId: id('ID of the endpoint group: id of one of the groups in getEndpoint.') })
    .strict()
);
export type GroupInput = z.infer<typeof GroupInputSchema>;

export const ListAlertsInputSchema = lazySchema(() =>
  z
    .object({
      statuses: z
        .array(z.enum(ALERT_STATUSES))
        .min(1)
        .max(5)
        .describe(`Keep any of these statuses: ${ALERT_STATUSES.join(', ')}.`)
        .optional(),
      severities: severities().optional(),
      types: z
        .array(
          z
            .string()
            .regex(ALERT_TYPE_PATTERN, { message: 'Use letters, digits and underscores only.' })
            .max(50)
            .describe('Alert type.')
        )
        .min(1)
        .max(20)
        .describe(
          'Keep any of these alert types, for example sigma, yara, hlai, vt, ransom, ioc, glimps or orion.'
        )
        .optional(),
      from: date('Keep alerts raised at or after this time.').optional(),
      to: date('Keep alerts raised at or before this time.').optional(),
      threatId: threatId()
        .describe('Keep the alerts of this threat: id in listThreats.')
        .optional(),
      ...page(),
    })
    .strict()
);
export type ListAlertsInput = z.infer<typeof ListAlertsInputSchema>;

export const ListThreatsInputSchema = lazySchema(() =>
  z
    .object({
      statuses: threatStatuses().optional(),
      severities: severities().optional(),
      createdAfter: date('Keep threats created at or after this time.').optional(),
      updatedAfter: date('Keep threats updated at or after this time.').optional(),
      ...page(),
    })
    .strict()
);
export type ListThreatsInput = z.infer<typeof ListThreatsInputSchema>;

export const UpdateThreatStatusInputSchema = lazySchema(() =>
  z
    .object({
      threatIds: z
        .array(threatId().describe('ID of a threat.'))
        .min(1)
        .max(MAX_LIST_ITEMS)
        .describe('IDs of the threats to change: id in listThreats.'),
      status: z
        .enum(THREAT_STATUSES)
        .describe(`New status of the threats: ${THREAT_STATUSES.join(', ')}.`),
      updateAlerts: z
        .boolean()
        .default(false)
        .describe(
          'Whether to also change the status of the alerts of these threats. Default false.'
        ),
    })
    .strict()
);
export type UpdateThreatStatusInput = z.infer<typeof UpdateThreatStatusInputSchema>;

export const AddThreatCommentInputSchema = lazySchema(() =>
  z
    .object({
      threatId: threatId().describe('ID of the threat: id in listThreats.'),
      comment: text(5000).describe('Text of the comment.'),
    })
    .strict()
);
export type AddThreatCommentInput = z.infer<typeof AddThreatCommentInputSchema>;

export const SearchTelemetryInputSchema = lazySchema(() =>
  z
    .object({
      agentId: agentId(),
      kind: z
        .enum(TELEMETRY_KINDS)
        .describe(`Kind of events to search: ${TELEMETRY_KINDS.join(', ')}.`),
      from: date('Keep events created at or after this time.').optional(),
      to: date('Keep events created at or before this time.').optional(),
      ...page(),
    })
    .strict()
);
export type SearchTelemetryInput = z.infer<typeof SearchTelemetryInputSchema>;

export const ListProcessesInputSchema = lazySchema(() =>
  z
    .object({
      agentId: agentId(),
      includeConnections: z
        .boolean()
        .default(false)
        .describe('Whether to also collect the network connections (default false).'),
      includeSignatures: z
        .boolean()
        .default(false)
        .describe('Whether to also check the signatures of the executables (default false).'),
    })
    .strict()
);
export type ListProcessesInput = z.infer<typeof ListProcessesInputSchema>;

export const DownloadFileInputSchema = lazySchema(() =>
  z
    .object({
      agentId: agentId(),
      path: text(4096).describe(
        'Full path of the file on the endpoint, for example C:\\Users\\jdoe\\Downloads\\setup.exe.'
      ),
    })
    .strict()
);
export type DownloadFileInput = z.infer<typeof DownloadFileInputSchema>;

export const SearchForIndicatorInputSchema = lazySchema(() =>
  z
    .object({
      agentId: agentId(),
      indicators: z
        .array(
          z
            .object({
              type: z
                .enum(['filename', 'filepath', 'regex', 'hash', 'registry'])
                .describe(`What the value is: ${INDICATOR_TYPE_MEANINGS}.`),
              value: text(2048).describe('Value to look for.'),
            })
            .strict()
            .refine(hasWholeHash, WHOLE_HASH)
            .describe('One indicator.')
        )
        .min(1)
        .max(MAX_LIST_ITEMS)
        .describe(
          `Indicators to look for on the endpoint, each one as { type, value }. The type says what the value is: ${INDICATOR_TYPE_MEANINGS}. Send at most one indicator of each type per call, and run the action again for the others.`
        ),
    })
    .strict()
);
export type SearchForIndicatorInput = z.infer<typeof SearchForIndicatorInputSchema>;

const jobKind = () =>
  z.enum(JOB_KINDS).describe('Kind of job, as returned by the action that started it.');

export const GetJobInputSchema = lazySchema(() =>
  z.object({ jobId: jobId(), kind: jobKind() }).strict()
);
export type GetJobInput = z.infer<typeof GetJobInputSchema>;

export const GetJobResultsInputSchema = lazySchema(() =>
  z.object({ jobId: jobId(), kind: jobKind(), ...page() }).strict()
);
export type GetJobResultsInput = z.infer<typeof GetJobResultsInputSchema>;

export const ListIocSourcesInputSchema = lazySchema(() =>
  z
    .object({
      search: name('Text to search for among the IOC sources.').optional(),
      ...page(),
    })
    .strict()
);
export type ListIocSourcesInput = z.infer<typeof ListIocSourcesInputSchema>;

export const CreateIocInputSchema = lazySchema(() =>
  z
    .object({
      sourceId: id('ID of the IOC source that receives the indicator: id in listIocSources.'),
      type: z
        .enum(['hash', 'ip_both', 'domain_name', 'url'])
        .describe(
          'Type of the indicator. ip_both is an IPv4 or IPv6 address, as source or destination.'
        ),
      value: text(2048).describe(
        'Value of the indicator. For a hash, give the whole MD5, SHA-1, or SHA-256.'
      ),
      detect: z
        .boolean()
        .default(true)
        .describe('Whether to ask for an alert on a match. Default true.'),
      block: z.boolean().default(false).describe('Whether to ask to block a match. Default false.'),
      quarantine: z
        .boolean()
        .default(false)
        .describe('Whether to ask to quarantine a match. Default false.'),
      description: z.string().max(1000).describe('Description of the indicator.').optional(),
    })
    .strict()
    .refine(hasWholeHash, WHOLE_HASH)
);
export type CreateIocInput = z.infer<typeof CreateIocInputSchema>;
