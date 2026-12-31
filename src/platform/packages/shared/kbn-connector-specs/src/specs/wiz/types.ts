/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

const MAX_PAGE_SIZE = 100;
const DEFAULT_PAGE_SIZE = 25;
const MAX_ID_LENGTH = 100;
const MAX_LIST_IDS = 50;
const MAX_NOTE_LENGTH = 1400;
const MAX_QUERY_LENGTH = 20000;
const MAX_VARIABLES = 1000;

const SEVERITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFORMATIONAL'] as const;
const FINDING_SEVERITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'NONE'] as const;
const STATUSES = ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'REJECTED'] as const;
const ISSUE_TYPES = [
  'TOXIC_COMBINATION',
  'THREAT_DETECTION',
  'CLOUD_CONFIGURATION',
  'ATTACK_SURFACE',
  'RISK_TOXIC_COMBINATION',
] as const;
const CHECK_RESULTS = ['PASS', 'FAIL', 'ERROR', 'NOT_ASSESSED'] as const;
const SCAN_TYPES = ['VIRTUAL_MACHINE', 'VOLUME'] as const;

const REJECTION_REASONS = ['FALSE_POSITIVE', 'EXCEPTION', 'WONT_FIX'] as const;
const THREAT_VERDICTS = [
  'MALICIOUS_THREAT',
  'NOT_MALICIOUS_THREAT',
  'SECURITY_TEST_THREAT',
  'PLANNED_ACTION_THREAT',
  'INCONCLUSIVE_THREAT',
] as const;
const RESOLUTION_REASONS = [
  'ISSUE_FIXED',
  'OBJECT_DELETED',
  ...REJECTION_REASONS,
  ...THREAT_VERDICTS,
] as const;

const DATE_HELP = 'ISO 8601 date and time, for example 2027-01-31T00:00:00Z';

const idSchema = lazySchema(() => z.string().trim().min(1).max(MAX_ID_LENGTH));
const dateSchema = lazySchema(() => z.iso.datetime({ offset: true }).max(40));
const noteSchema = lazySchema(() => z.string().trim().min(1).max(MAX_NOTE_LENGTH));
const statusFilterSchema = lazySchema(() => z.array(z.enum(STATUSES)).min(1).max(STATUSES.length));
const idFilterSchema = lazySchema(() => z.array(idSchema).min(1).max(MAX_LIST_IDS));

const pagingSchema = lazySchema(() =>
  z.object({
    first: z
      .number()
      .int()
      .min(1)
      .max(MAX_PAGE_SIZE)
      .default(DEFAULT_PAGE_SIZE)
      .describe('Page size, 1 to 100 (default 25)'),
    after: z
      .string()
      .trim()
      .min(1)
      .max(2048)
      .optional()
      .describe(
        'Cursor of the next page: pageInfo.endCursor of the previous page. Keep the same filters'
      ),
  })
);

export const ListIssuesInputSchema = lazySchema(() =>
  z
    .object({
      severity: z
        .array(z.enum(SEVERITIES))
        .min(1)
        .max(SEVERITIES.length)
        .optional()
        .describe('Issue severities to include'),
      status: statusFilterSchema.optional().describe('Issue statuses to include'),
      projectIds: idFilterSchema
        .optional()
        .describe('Wiz project ids to include, for example projects[].id of an issue'),
      types: z
        .array(z.enum(ISSUE_TYPES))
        .min(1)
        .max(ISSUE_TYPES.length)
        .optional()
        .describe('Issue types to include'),
      resourceId: idSchema
        .optional()
        .describe(
          'Wiz graph entity id of the affected resource: graphEntity.id from searchResources, or entitySnapshot.id of another issue'
        ),
      ...pagingSchema.shape,
    })
    .strict()
);
export type ListIssuesInput = z.infer<typeof ListIssuesInputSchema>;

export const IssueIdInputSchema = lazySchema(() =>
  z.object({ issueId: idSchema.describe('Wiz issue id, from listIssues') }).strict()
);
export type IssueIdInput = z.infer<typeof IssueIdInputSchema>;

export const ResolveIssueInputSchema = lazySchema(() =>
  z
    .object({
      issueId: idSchema.describe('Wiz issue id, from listIssues'),
      resolutionReason: z
        .enum(RESOLUTION_REASONS)
        .describe(
          'Why the issue is resolved. The values ending in _THREAT are verdicts for threat detections'
        ),
      resolutionNote: noteSchema.optional().describe('Note stored with the resolution'),
    })
    .strict()
);
export type ResolveIssueInput = z.infer<typeof ResolveIssueInputSchema>;

export const RejectIssueInputSchema = lazySchema(() =>
  z
    .object({
      issueId: idSchema.describe('Wiz issue id, from listIssues'),
      resolutionReason: z
        .enum(REJECTION_REASONS)
        .describe(
          'Why the issue is rejected: FALSE_POSITIVE, EXCEPTION (accepted risk) or WONT_FIX'
        ),
      resolutionNote: noteSchema
        .optional()
        .describe('Comment stored with the rejection. Some Wiz tenants require one'),
      expiresAt: dateSchema
        .optional()
        .describe(`When the rejection expires. ${DATE_HELP}. Leave it out for no expiry date`),
    })
    .strict()
);
export type RejectIssueInput = z.infer<typeof RejectIssueInputSchema>;

export const SetIssueDueDateInputSchema = lazySchema(() =>
  z
    .object({
      issueId: idSchema.describe('Wiz issue id, from listIssues'),
      dueAt: dateSchema.describe(`New due date. ${DATE_HELP}`),
    })
    .strict()
);
export type SetIssueDueDateInput = z.infer<typeof SetIssueDueDateInputSchema>;

export const AddIssueNoteInputSchema = lazySchema(() =>
  z
    .object({
      issueId: idSchema.describe('Wiz issue id, from listIssues'),
      note: noteSchema.describe('Text of the note'),
    })
    .strict()
);
export type AddIssueNoteInput = z.infer<typeof AddIssueNoteInputSchema>;

export const ListThreatsInputSchema = lazySchema(() =>
  z
    .object({
      severity: z
        .array(z.enum(SEVERITIES))
        .min(1)
        .max(SEVERITIES.length)
        .optional()
        .describe('Threat severities to include'),
      status: statusFilterSchema.optional().describe('Threat statuses to include'),
      projectIds: idFilterSchema
        .optional()
        .describe('Wiz project ids to include, for example projects[].id of a threat'),
      cloudAccountIds: idFilterSchema
        .optional()
        .describe(
          'Wiz ids of cloud accounts or cloud organizations to include, for example cloudAccount.id from searchResources'
        ),
      resourceId: z
        .string()
        .trim()
        .min(1)
        .max(200)
        .optional()
        .describe(
          'Wiz id of a resource involved in the threat, for example threatDetectionDetails.resources[].id from getThreat'
        ),
      createdAfter: dateSchema
        .optional()
        .describe(`Only threats created after this time. ${DATE_HELP}`),
      ...pagingSchema.shape,
    })
    .strict()
);
export type ListThreatsInput = z.infer<typeof ListThreatsInputSchema>;

const THREAT_ID_HELP = 'Wiz threat id (the id of a threat detection issue), from listThreats';

export const ThreatIdInputSchema = lazySchema(() =>
  z.object({ threatId: idSchema.describe(THREAT_ID_HELP) }).strict()
);
export type ThreatIdInput = z.infer<typeof ThreatIdInputSchema>;

export const ResolveThreatInputSchema = lazySchema(() =>
  z
    .object({
      threatId: idSchema.describe(THREAT_ID_HELP),
      resolutionReason: z
        .enum(THREAT_VERDICTS)
        .optional()
        .describe('Verdict on the threat. Set it whenever a verdict is known: Wiz may require it'),
      resolutionNote: noteSchema.optional().describe('Note stored with the resolution'),
    })
    .strict()
);
export type ResolveThreatInput = z.infer<typeof ResolveThreatInputSchema>;

export const AddThreatCommentInputSchema = lazySchema(() =>
  z
    .object({
      threatId: idSchema.describe(THREAT_ID_HELP),
      comment: noteSchema.describe('Text of the comment'),
    })
    .strict()
);
export type AddThreatCommentInput = z.infer<typeof AddThreatCommentInputSchema>;

export const ResourceIdInputSchema = lazySchema(() =>
  z
    .object({
      resourceId: idSchema.describe(
        'Wiz cloud resource id: the id field of a searchResources result'
      ),
    })
    .strict()
);
export type ResourceIdInput = z.infer<typeof ResourceIdInputSchema>;

export const SearchResourcesInputSchema = lazySchema(() =>
  z
    .object({
      search: z
        .string()
        .trim()
        .min(1)
        .max(512)
        .optional()
        .describe('Free text, for example a resource name'),
      providerUniqueId: z
        .string()
        .trim()
        .min(1)
        .max(2048)
        .optional()
        .describe('Exact cloud provider id, for example an ARN'),
      externalId: z
        .string()
        .trim()
        .min(1)
        .max(2048)
        .optional()
        .describe('Exact external id, for example an instance id'),
      types: z
        .array(z.string().trim().min(1).max(80))
        .min(1)
        .max(50)
        .optional()
        .describe('Wiz resource types to include, for example VIRTUAL_MACHINE'),
      ...pagingSchema.shape,
    })
    .strict()
);
export type SearchResourcesInput = z.infer<typeof SearchResourcesInputSchema>;

const FINDING_RESOURCE_HELP = 'Wiz resource id: the id field of a searchResources result';

export const ListVulnerabilityFindingsInputSchema = lazySchema(() =>
  z
    .object({
      severity: z
        .array(z.enum(FINDING_SEVERITIES))
        .min(1)
        .max(FINDING_SEVERITIES.length)
        .optional()
        .describe('Vulnerability severities to include'),
      status: statusFilterSchema.optional().describe('Finding statuses to include'),
      resourceId: idSchema.optional().describe(FINDING_RESOURCE_HELP),
      ...pagingSchema.shape,
    })
    .strict()
);
export type ListVulnerabilityFindingsInput = z.infer<typeof ListVulnerabilityFindingsInputSchema>;

export const ListConfigurationFindingsInputSchema = lazySchema(() =>
  z
    .object({
      severity: z
        .array(z.enum(FINDING_SEVERITIES))
        .min(1)
        .max(FINDING_SEVERITIES.length)
        .optional()
        .describe('Finding severities to include'),
      status: statusFilterSchema.optional().describe('Finding statuses to include'),
      result: z
        .array(z.enum(CHECK_RESULTS))
        .min(1)
        .max(CHECK_RESULTS.length)
        .optional()
        .describe('Check results to include'),
      resourceId: idSchema.optional().describe(FINDING_RESOURCE_HELP),
      ...pagingSchema.shape,
    })
    .strict()
);
export type ListConfigurationFindingsInput = z.infer<typeof ListConfigurationFindingsInputSchema>;

export const RunGraphQLQueryInputSchema = lazySchema(() =>
  z
    .object({
      query: z
        .string()
        .trim()
        .min(1)
        .max(MAX_QUERY_LENGTH)
        .describe(
          'GraphQL document with one query operation, for example query { projects(first: 10) { nodes { id name } } }. Mutations and subscriptions are refused'
        ),
      variables: z
        .record(z.string().max(255), z.unknown())
        .refine((value) => Object.keys(value).length <= MAX_VARIABLES, {
          message: `A maximum of ${MAX_VARIABLES} variables is allowed.`,
        })
        .optional()
        .describe('Variables of the query, as a key and value map'),
    })
    .strict()
);
export type RunGraphQLQueryInput = z.infer<typeof RunGraphQLQueryInputSchema>;

export const RescanResourceInputSchema = lazySchema(() =>
  z
    .object({
      resourceId: idSchema.describe(
        'Wiz graph entity id of the virtual machine or disk: graphEntity.id from searchResources'
      ),
      type: z.enum(SCAN_TYPES).describe('Type of the resource: VIRTUAL_MACHINE or VOLUME (a disk)'),
    })
    .strict()
);
export type RescanResourceInput = z.infer<typeof RescanResourceInputSchema>;

export const ProjectIdInputSchema = lazySchema(() =>
  z
    .object({
      projectId: idSchema.describe('Wiz project id, for example projects[].id of an issue'),
    })
    .strict()
);
export type ProjectIdInput = z.infer<typeof ProjectIdInputSchema>;
