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
// Shared bounds and value lists
// =============================================================================

/** Connector bound on limit, so a page stays readable for an agent; ThreatStream allows 1,000. */
export const MAX_PAGE_SIZE = 100;
/** Connector bound on offset; past 10,000 rows ThreatStream recommends update_id ordering. */
export const MAX_OFFSET = 10_000;
/** 32 MiB once decoded: a connector bound, ThreatStream states no upload size limit. */
export const FILE_MAX_BYTES = 32 * 1024 * 1024;
export const FILE_CONTENT_MAX_LENGTH = Math.ceil(FILE_MAX_BYTES / 3) * 4;

const OBSERVABLE_TYPES = ['domain', 'email', 'ip', 'md5', 'string', 'url'] as const;
const IMPORT_OBSERVABLE_TYPES = ['domain', 'email', 'ip', 'md5', 'url'] as const;
const OBSERVABLE_STATUSES = ['active', 'inactive', 'falsepos'] as const;
const PRIORITIES = ['very low', 'low', 'medium', 'high', 'very high'] as const;
const ASSIGNEE_TYPES = ['user', 'tsworkgroup'] as const;
export const SANDBOXES = ['anomali', 'joe', 'polyswarm', 'vmray'] as const;
export const CLASSIFICATIONS = ['public', 'private'] as const;
/** The classification sent when the caller sets none. */
export const DEFAULT_CLASSIFICATION: (typeof CLASSIFICATIONS)[number] = 'private';

/** Entity types an investigation element can link (r_type; intelligence is sent as intelligence2). */
export const INVESTIGATION_ELEMENT_TYPES = [
  'actor',
  'campaign',
  'incident',
  'intelligence',
  'signature',
  'tipreport',
  'ttp',
  'vulnerability',
] as const;

/** Threat-model entity types of the bulk_add association route. */
export const THREAT_MODEL_ENTITY_TYPES = [
  'actor',
  'attackpattern',
  'campaign',
  'courseofaction',
  'identity',
  'infrastructure',
  'intrusionset',
  'incident',
  'malware',
  'signature',
  'tipreport',
  'tool',
  'ttp',
  'vulnerability',
] as const;

export const THREAT_MODEL_SEARCH_TYPES = [
  'actor',
  'attackpattern',
  'campaign',
  'incident',
  'malware',
  'signature',
  'tipreport',
  'ttp',
  'vulnerability',
] as const;

/** A ThreatStream numeric id; numeric strings are accepted, as create calls return ids as strings. */
export const idField = (description: string) =>
  z.coerce.number().int().min(1).max(Number.MAX_SAFE_INTEGER).describe(description);

export const pageFields = () => ({
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE_SIZE)
    .optional()
    .describe(`Rows per page, 1 to ${MAX_PAGE_SIZE} (default 20).`),
  offset: z
    .number()
    .int()
    .min(0)
    .max(MAX_OFFSET)
    .optional()
    .describe(
      'Row offset of the page (0 to 10,000). For the next page add the number of rows returned, or follow meta.next.'
    ),
});

const confidenceField = (description: string) =>
  z.number().int().min(0).max(100).optional().describe(description);

const tlpField = (description: string) =>
  z.string().trim().min(1).max(32).optional().describe(description);

const tagsField = (description: string) =>
  z
    .array(
      z
        .object({
          name: z.string().trim().min(1).max(128).describe('Tag name.'),
          tlp: z
            .string()
            .trim()
            .min(1)
            .max(32)
            .optional()
            .describe(
              'Tag visibility: red (your organization only) or white (all ThreatStream users with access to the data). Left out, ThreatStream uses white.'
            ),
        })
        .strict()
    )
    .min(1)
    .max(100)
    .optional()
    .describe(description);

const investigationStatusField = () =>
  z
    .string()
    .trim()
    .min(1)
    .max(32)
    .optional()
    .describe('Investigation status, for example unassigned, pending, in-progress or completed.');

const associationsField = (description: string) =>
  z
    .array(
      z
        .object({
          type: z
            .enum(INVESTIGATION_ELEMENT_TYPES)
            .describe('Entity type; intelligence means an observable.'),
          id: idField('Entity id, for example an observable id from searchIntelligence.'),
          addRelatedIndicators: z
            .boolean()
            .optional()
            .describe('Also add the observables related to this entity.'),
        })
        .strict()
    )
    .min(1)
    .max(100)
    .optional()
    .describe(description);

const exactlyOneAssigneeRule = (input: { assigneeId?: number; assigneeType?: string }) =>
  (input.assigneeId === undefined) === (input.assigneeType === undefined);
const ASSIGNEE_RULE_MESSAGE = 'Give assigneeId and assigneeType together.';

// =============================================================================
// Intelligence (observables)
// =============================================================================

export const SearchIntelligenceInputSchema = lazySchema(() =>
  z
    .object({
      value: z
        .string()
        .trim()
        .min(1)
        .max(2000)
        .optional()
        .describe('Observable value to match, for example 198.51.100.7 or evil.example.com.'),
      valueMatch: z
        .enum(['exact', 'contains', 'startswith'])
        .optional()
        .describe('How value matches (default exact). contains needs at least 3 characters.'),
      type: z.enum(OBSERVABLE_TYPES).optional().describe('Observable type.'),
      itype: z
        .string()
        .trim()
        .min(1)
        .max(64)
        .optional()
        .describe('Indicator type, for example mal_ip, apt_domain or phish_url.'),
      minConfidence: confidenceField('Minimum confidence, 0 to 100.'),
      status: z.enum(OBSERVABLE_STATUSES).optional().describe('Observable status.'),
      tlp: z
        .string()
        .trim()
        .min(1)
        .max(64)
        .optional()
        .describe('TLP; a comma list matches any of them, for example red,amber.'),
      threatType: z
        .string()
        .trim()
        .min(1)
        .max(64)
        .optional()
        .describe('Threat type, for example malware, apt, c2 or phish.'),
      feedId: z
        .number()
        .int()
        .min(0)
        .max(Number.MAX_SAFE_INTEGER)
        .optional()
        .describe('Source feed id; 0 means created by users of your organization.'),
      query: z
        .string()
        .trim()
        .min(1)
        .max(4000)
        .optional()
        .describe(
          'Advanced ThreatStream query instead of the filters above, for example (type=ip AND confidence>=80).'
        ),
      orderBy: z
        .string()
        .trim()
        .min(1)
        .max(64)
        .optional()
        .describe('Sort field, - for descending, for example -modified_ts.'),
      ...pageFields(),
    })
    .strict()
    .refine(
      (input) =>
        input.query === undefined ||
        [
          input.value,
          input.type,
          input.itype,
          input.minConfidence,
          input.status,
          input.tlp,
          input.threatType,
          input.feedId,
        ].every((field) => field === undefined),
      { message: 'query cannot be combined with the other filters.' }
    )
    .refine((input) => input.valueMatch === undefined || input.value !== undefined, {
      message: 'valueMatch needs value.',
    })
    .refine((input) => input.valueMatch !== 'contains' || (input.value?.length ?? 0) >= 3, {
      message: 'valueMatch contains needs a value of at least 3 characters.',
    })
);
export type SearchIntelligenceInput = z.infer<typeof SearchIntelligenceInputSchema>;

export const GetIndicatorReputationInputSchema = lazySchema(() =>
  z
    .object({
      value: z
        .string()
        .trim()
        .min(1)
        .max(2000)
        .describe('Exact IP, domain, URL, file hash or email to look up.'),
      type: z.enum(OBSERVABLE_TYPES).optional().describe('Narrow the lookup to one type.'),
      includeInactive: z
        .boolean()
        .optional()
        .describe('Also return inactive and false-positive records (default false).'),
    })
    .strict()
);
export type GetIndicatorReputationInput = z.infer<typeof GetIndicatorReputationInputSchema>;

export const GetObservableInputSchema = lazySchema(() =>
  z.object({ id: idField('Observable id, for example 123456789.') }).strict()
);
export type GetObservableInput = z.infer<typeof GetObservableInputSchema>;

export const ImportObservablesInputSchema = lazySchema(() =>
  z
    .object({
      observables: z
        .array(
          z
            .object({
              // With approval the values are sent one per line, so a line break would add observables.
              value: z
                .string()
                .trim()
                .min(1)
                .max(2000)
                .regex(/^[^\r\n]*$/, 'An observable value cannot contain line breaks.')
                .describe('Observable value, without line breaks.'),
              type: z.enum(IMPORT_OBSERVABLE_TYPES).describe('Observable type.'),
              itype: z
                .string()
                .trim()
                .min(1)
                .max(64)
                .optional()
                .describe(
                  'Indicator type, for example mal_ip. Required when requireApproval is false.'
                ),
            })
            .strict()
        )
        .min(1)
        .max(1000)
        .describe('Observables to import (1 to 1000).'),
      requireApproval: z
        .boolean()
        .optional()
        .describe(
          'true (default): create an import session a person approves in ThreatStream. false: make the observables active at once.'
        ),
      classification: z
        .enum(CLASSIFICATIONS)
        .optional()
        .describe(
          'Visibility of the observables (default private). Other ThreatStream users might see public ones.'
        ),
      confidence: confidenceField(
        'Confidence 0 to 100. md5 and email observables without it are imported as false positives.'
      ),
      threatType: z
        .string()
        .trim()
        .min(1)
        .max(64)
        .optional()
        .describe(
          'Threat type, for example malware, apt, c2 or phish. Required when requireApproval is true.'
        ),
      tlp: tlpField('TLP of the observables: red, amber, amber+strict, green or clear.'),
      tags: tagsField('Tags for the imported observables (1 to 100).'),
      expirationTs: z.iso
        .datetime({ offset: true })
        .max(40)
        .optional()
        .describe('Expiry time, ISO 8601 (default 90 days from now).'),
    })
    .strict()
    .refine((input) => input.requireApproval !== false || input.observables.every((o) => o.itype), {
      message: 'Every observable needs itype when requireApproval is false.',
    })
    .refine((input) => input.requireApproval === false || input.threatType !== undefined, {
      message: 'threatType is required when requireApproval is true.',
    })
);
export type ImportObservablesInput = z.infer<typeof ImportObservablesInputSchema>;

export const GetImportSessionInputSchema = lazySchema(() =>
  z.object({ id: idField('Import session id (import_session_id), for example 482.') }).strict()
);
export type GetImportSessionInput = z.infer<typeof GetImportSessionInputSchema>;

export const UpdateObservableInputSchema = lazySchema(() =>
  z
    .object({
      id: idField('Observable id.'),
      status: z.enum(OBSERVABLE_STATUSES).optional().describe('New status.'),
      confidence: confidenceField('New confidence, 0 to 100.'),
      expirationTs: z.iso
        .datetime({ offset: true })
        .max(40)
        .optional()
        .describe('New expiry time, ISO 8601.'),
      tlp: tlpField('New TLP: red, amber, amber+strict, green or clear.'),
      tags: tagsField('Tags to set on the observable (1 to 100).'),
    })
    .strict()
    .refine(
      (input) =>
        [input.status, input.confidence, input.expirationTs, input.tlp, input.tags].some(
          (field) => field !== undefined
        ),
      { message: 'Give at least one of status, confidence, expirationTs, tlp or tags.' }
    )
);
export type UpdateObservableInput = z.infer<typeof UpdateObservableInputSchema>;

// =============================================================================
// Investigations (incidents)
// =============================================================================

export const CreateIncidentInputSchema = lazySchema(() =>
  z
    .object({
      name: z.string().trim().min(1).max(255).describe('Investigation name.'),
      description: z
        .string()
        .max(10000)
        .optional()
        .describe('Description; HTML is allowed, for example <p>From alert 42</p>.'),
      severity: z.enum(PRIORITIES).optional().describe('Priority of the investigation.'),
      status: investigationStatusField(),
      tlp: tlpField('TLP, for example green or clear.'),
      tags: z
        .array(z.string().trim().min(1).max(128))
        .min(1)
        .max(50)
        .optional()
        .describe('Tags (1 to 50).'),
      assigneeId: idField('User or workgroup id to assign.').optional(),
      assigneeType: z.enum(ASSIGNEE_TYPES).optional().describe('Kind of assignee.'),
      associations: associationsField('Entities to link at creation (1 to 100).'),
    })
    .strict()
    .refine(exactlyOneAssigneeRule, { message: ASSIGNEE_RULE_MESSAGE })
);
export type CreateIncidentInput = z.infer<typeof CreateIncidentInputSchema>;

export const UpdateIncidentInputSchema = lazySchema(() =>
  z
    .object({
      id: idField('Investigation id.'),
      status: investigationStatusField(),
      severity: z.enum(PRIORITIES).optional().describe('New priority.'),
      assigneeId: idField('User or workgroup id to assign.').optional(),
      assigneeType: z.enum(ASSIGNEE_TYPES).optional().describe('Kind of assignee.'),
      associations: associationsField('Entities to link (1 to 100).'),
    })
    .strict()
    .refine(
      (input) =>
        [input.status, input.severity, input.assigneeId, input.associations].some(
          (field) => field !== undefined
        ),
      { message: 'Give at least one of status, severity, assigneeId or associations.' }
    )
    .refine(exactlyOneAssigneeRule, { message: ASSIGNEE_RULE_MESSAGE })
);
export type UpdateIncidentInput = z.infer<typeof UpdateIncidentInputSchema>;

export const GetIncidentInputSchema = lazySchema(() =>
  z.object({ id: idField('Investigation id.') }).strict()
);
export type GetIncidentInput = z.infer<typeof GetIncidentInputSchema>;

export const ListIncidentsInputSchema = lazySchema(() =>
  z
    .object({
      status: investigationStatusField(),
      orderBy: z
        .string()
        .trim()
        .min(1)
        .max(64)
        .optional()
        .describe('Sort field, - for descending, for example -created_ts.'),
      ...pageFields(),
    })
    .strict()
);
export type ListIncidentsInput = z.infer<typeof ListIncidentsInputSchema>;
