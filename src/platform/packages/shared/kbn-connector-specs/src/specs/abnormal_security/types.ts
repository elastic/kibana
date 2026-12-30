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
  ATTACK_STRATEGIES,
  ATTACK_VECTORS,
  CAMPAIGN_ATTACK_TYPES,
  CASE_COMMENT_MAX,
  CASE_STATUS_ACTIONS,
  CUSTOMER_OVERRIDES,
  FILTER_MAX,
  ID_MAX,
  IMPERSONATED_PARTIES,
  NAME_MAX,
  PAGE_NUMBER_MAX,
  PAGE_SIZE_MAX,
  RESOLUTION_STATUSES,
  SUBJECT_MAX,
  THREAT_ATTACK_TYPES,
  THREAT_TOPICS,
} from './constants';

/** Abnormal IDs are 8-4-4-4-12 hex strings but not always RFC 4122 UUIDs, so z.uuid() would reject them. */
const uuidField = (description: string) => z.guid().max(36).describe(description);

/** An Abnormal ID without a documented format, used as one URL path segment. */
const idField = (description: string) =>
  z
    .string()
    .trim()
    .min(1)
    .max(ID_MAX)
    .refine((value) => value !== '.' && value !== '..', { message: 'Not a valid ID' })
    .describe(description);

const textFilter = (max: number, description: string) =>
  z.string().trim().min(1).max(max).optional().describe(description);

const timeFilter = (keys: string) =>
  textFilter(
    FILTER_MAX,
    `Time window: "<key> gte YYYY-MM-DDTHH:MM:SSZ lte YYYY-MM-DDTHH:MM:SSZ" (UTC, gte or lte or both) with key ${keys}, for example "receivedTime gte 2026-11-01T00:00:00Z". Paging works only with a filter.`
  );

const pageFields = () => ({
  pageSize: z
    .number()
    .int()
    .min(1)
    .max(PAGE_SIZE_MAX)
    .optional()
    .describe(
      'Results per page, 1 to 100 (connector cap; Abnormal default 100). Applied only with a filter.'
    ),
  pageNumber: z
    .number()
    .int()
    .min(1)
    .max(PAGE_NUMBER_MAX)
    .optional()
    .describe('1-based page number; pass nextPageNumber back. Applied only with a filter.'),
});

export const ListThreatsInputSchema = lazySchema(() =>
  z.strictObject({
    filter: timeFilter('receivedTime or latestTimeRemediated'),
    ...pageFields(),
    source: z
      .enum(['all', 'attacks', 'borderline', 'spam'])
      .optional()
      .describe('Detection source (Abnormal default all).'),
    sender: textFilter(NAME_MAX, 'Sender name or email address.'),
    recipient: textFilter(NAME_MAX, 'Recipient name or email address.'),
    subject: textFilter(SUBJECT_MAX, 'Email subject.'),
    topic: z.enum(THREAT_TOPICS).optional().describe('Attack topic.'),
    attackType: z.enum(THREAT_ATTACK_TYPES).optional().describe('Attack type.'),
    attackVector: z.enum(ATTACK_VECTORS).optional().describe('Attack vector.'),
    attackStrategy: z.enum(ATTACK_STRATEGIES).optional().describe('Attack strategy.'),
    impersonatedParty: z.enum(IMPERSONATED_PARTIES).optional().describe('Impersonated party.'),
    remediationStatus: z
      .array(z.string().trim().min(1).max(128))
      .min(1)
      .max(50)
      .optional()
      .describe('Remediation statuses to match, for example ["Auto-Remediated"].'),
    customerOverride: z
      .array(z.enum(CUSTOMER_OVERRIDES))
      .min(1)
      .max(CUSTOMER_OVERRIDES.length)
      .optional()
      .describe('Customer override types to match.'),
    subtenantId: z
      .number()
      .int()
      .min(0)
      .max(2147483647)
      .optional()
      .describe('Numeric recipient sub-tenant ID.'),
    campaignId: uuidField('Limit to one campaign, given by its threatId.').optional(),
  })
);
export type ListThreatsInput = z.infer<typeof ListThreatsInputSchema>;

export const GetThreatInputSchema = lazySchema(() =>
  z.strictObject({
    threatId: uuidField('Threat ID (UUID) from listThreats.'),
  })
);
export type GetThreatInput = z.infer<typeof GetThreatInputSchema>;

export const RemediateThreatInputSchema = lazySchema(() =>
  z.strictObject({
    threatId: uuidField('Threat ID (UUID) from listThreats.'),
    action: z
      .enum(['remediate', 'unremediate'])
      .describe('remediate removes the messages from the mailboxes; unremediate restores them.'),
  })
);
export type RemediateThreatInput = z.infer<typeof RemediateThreatInputSchema>;

export const ThreatActionStatusInputSchema = lazySchema(() =>
  z.strictObject({
    threatId: uuidField('Threat ID (UUID).'),
    actionId: uuidField('action_id returned by remediateThreat.'),
  })
);
export type ThreatActionStatusInput = z.infer<typeof ThreatActionStatusInputSchema>;

export const ListCasesInputSchema = lazySchema(() =>
  z.strictObject({ filter: timeFilter('lastModifiedTime'), ...pageFields() })
);
export type ListCasesInput = z.infer<typeof ListCasesInputSchema>;

export const CaseIdInputSchema = lazySchema(() =>
  z.strictObject({ caseId: idField('Case ID from listCases.') })
);
export type CaseIdInput = z.infer<typeof CaseIdInputSchema>;

export const UpdateCaseStatusInputSchema = lazySchema(() =>
  z
    .strictObject({
      caseId: idField('Case ID from listCases.'),
      action: z
        .enum(CASE_STATUS_ACTIONS)
        .describe(
          'New status. acknowledge_resolved resolves the case; remediated_externally records a remediation done outside Abnormal.'
        ),
      resolutionStatus: z
        .enum(RESOLUTION_STATUSES)
        .optional()
        .describe('Resolution verdict; only with acknowledge_resolved (Abnormal default UNKNOWN).'),
      comment: z
        .string()
        .trim()
        .min(1)
        .max(CASE_COMMENT_MAX)
        .optional()
        .describe('Resolution comment; only with acknowledge_resolved.'),
    })
    .refine(
      (input) =>
        input.action === 'acknowledge_resolved' ||
        (input.resolutionStatus === undefined && input.comment === undefined),
      {
        message:
          'updateCaseStatus: resolutionStatus and comment are only valid with action acknowledge_resolved',
      }
    )
);
export type UpdateCaseStatusInput = z.infer<typeof UpdateCaseStatusInputSchema>;

export const CaseActionStatusInputSchema = lazySchema(() =>
  z.strictObject({
    caseId: idField('Case ID.'),
    actionId: uuidField('actionId returned by updateCaseStatus.'),
  })
);
export type CaseActionStatusInput = z.infer<typeof CaseActionStatusInputSchema>;

export const ListAbuseCampaignsInputSchema = lazySchema(() =>
  z.strictObject({
    filter: timeFilter('lastReportedTime or receivedTime (Abnormal default: last 24 hours)'),
    ...pageFields(),
    sender: textFilter(NAME_MAX, 'Sender name or email address.'),
    recipient: textFilter(NAME_MAX, 'Recipient name or email address.'),
    subject: textFilter(SUBJECT_MAX, 'Email subject.'),
    reporter: textFilter(NAME_MAX, 'Name or email address of the user who reported the email.'),
    attackType: z.enum(CAMPAIGN_ATTACK_TYPES).optional().describe('Attack type.'),
    threatType: z
      .enum(['All', 'Malicious', 'Safe', 'Spam'])
      .optional()
      .describe("Abnormal's judgement of the campaign."),
    sortField: z
      .enum(['lastReportedTime', 'receivedTime'])
      .optional()
      .describe('Sort field (Abnormal default lastReportedTime).'),
    sortOrder: z.enum(['asc', 'desc']).optional().describe('Sort order (Abnormal default desc).'),
  })
);
export type ListAbuseCampaignsInput = z.infer<typeof ListAbuseCampaignsInputSchema>;

export const GetAbuseCampaignInputSchema = lazySchema(() =>
  z.strictObject({ campaignId: uuidField('Campaign ID (UUID) from listAbuseCampaigns.') })
);
export type GetAbuseCampaignInput = z.infer<typeof GetAbuseCampaignInputSchema>;

export const SubmitFalseNegativeReportInputSchema = lazySchema(() =>
  z.strictObject({
    recipientEmail: z
      .string()
      .trim()
      .min(1)
      .max(NAME_MAX)
      .describe('Email address of the recipient of the missed email.'),
    senderEmail: z
      .string()
      .trim()
      .min(1)
      .max(NAME_MAX)
      .describe('Email address of the sender of the missed email.'),
    subject: z.string().trim().min(1).max(SUBJECT_MAX).describe('Subject of the missed email.'),
    receivedDate: z.iso
      .date()
      .max(10)
      .optional()
      .describe('Date the email was received, YYYY-MM-DD.'),
    description: z
      .string()
      .trim()
      .min(1)
      .max(10000)
      .optional()
      .describe('More context about the missed attack.'),
  })
);
export type SubmitFalseNegativeReportInput = z.infer<typeof SubmitFalseNegativeReportInputSchema>;

export const ListVendorCasesInputSchema = lazySchema(() =>
  z.strictObject({ filter: timeFilter('firstObservedTime or lastModifiedTime'), ...pageFields() })
);
export type ListVendorCasesInput = z.infer<typeof ListVendorCasesInputSchema>;

export const VendorCaseIdInputSchema = lazySchema(() =>
  z.strictObject({
    caseId: z
      .union([z.number().int().min(0), idField('Vendor case ID.')])
      .describe('Vendor case ID (vendorCaseId, an integer) from listVendorCases.'),
  })
);
export type VendorCaseIdInput = z.infer<typeof VendorCaseIdInputSchema>;
