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
  ARTIFACT_SOURCE_MAX,
  ARTIFACT_SUMMARY_MAX,
  ARTIFACT_TYPE_MAX,
  ATTRIBUTE_VALUE_MAX,
  CASE_DESCRIPTION_MAX,
  CASE_RESOLUTIONS,
  CASE_SEVERITIES,
  CASE_STATUSES,
  EVENT_STATUSES,
  GROUP_NAME_MAX,
  GROUP_STATUSES,
  GROUP_TYPES,
  ID_MAX,
  INCIDENT_STATUSES,
  INDICATOR_TYPES,
  INDICATOR_VALUE_MAX,
  LIST_MAX,
  NOTE_MAX,
  REGISTRY_VALUE_TYPES,
  RESULT_LIMIT_MAX,
  SHORT_TEXT_MAX,
  TAG_MAX,
  TAG_MODES,
  TASK_DESCRIPTION_MAX,
  TASK_STATUSES,
  TQL_MAX,
} from './constants';

const idField = (what: string) =>
  z
    .number()
    .int()
    .min(1)
    .max(ID_MAX)
    .describe(`Numeric id of the ${what}. ThreatConnect ids are large integers (around 2.25e15).`);

const text = (max: number, description: string) =>
  z.string().trim().min(1).max(max).describe(description);

const owner = (search: boolean) =>
  text(
    SHORT_TEXT_MAX,
    search
      ? 'Owner name (Organization, Community or Source) to search. Without it every owner the API user can read is searched.'
      : "Owner name (Organization, Community or Source) to act in. Default: the API user's Organization."
  ).optional();

const tagList = (description: string) =>
  z.array(text(TAG_MAX, 'Tag name, up to 128 characters.')).max(LIST_MAX).describe(description);

const indicatorType = (description: string) => z.enum(INDICATOR_TYPES).describe(description);

const isoDate = (description: string) =>
  z.iso.datetime({ offset: true }).max(40).describe(description);

const paging = () => ({
  sorting: text(SHORT_TEXT_MAX, "Sort, for example 'dateAdded DESC'.").optional(),
  resultStart: z
    .number()
    .int()
    .min(0)
    .max(ID_MAX)
    .optional()
    .describe('Offset of the first item (default 0). Add resultLimit to read the next page.'),
  resultLimit: z
    .number()
    .int()
    .min(1)
    .max(RESULT_LIMIT_MAX)
    .optional()
    .describe('Page size, 1-10000 (ThreatConnect default 100). Keep it at 100 or less for agents.'),
});

const userAssignee = () =>
  z.strictObject({
    type: z.literal('User').describe('Assign a user.'),
    name: text(SHORT_TEXT_MAX, 'ThreatConnect user name.'),
  });
const groupAssignee = () =>
  z.strictObject({
    type: z.literal('Group').describe('Assign a user group.'),
    name: text(SHORT_TEXT_MAX, 'ThreatConnect user group name.'),
  });

const newAssignee = () =>
  z
    .discriminatedUnion('type', [userAssignee(), groupAssignee()])
    .describe("Assignee: {type: 'User' or 'Group', name}.");

const changedAssignee = () =>
  z
    .discriminatedUnion('type', [
      userAssignee(),
      groupAssignee(),
      z.strictObject({ type: z.literal('None').describe('Clear the assignee.') }),
    ])
    .describe("Assignee: {type: 'User' or 'Group', name}, or {type: 'None'} to clear it.");

const atLeastOne =
  (keys: string[]) =>
  (input: Record<string, unknown>): boolean =>
    keys.some((key) => input[key] !== undefined);

const FILE_HASH = /^([0-9a-fA-F]{32}|[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/;

// ---------- Indicators ----------

export const LookupIndicatorInputSchema = lazySchema(() =>
  z
    .strictObject({
      value: text(
        INDICATOR_VALUE_MAX,
        'Indicator value as ThreatConnect shows it, for example 1.2.3.4, bad.example.com, a URL or a hash. Give value or indicatorId.'
      ).optional(),
      indicatorId: idField('indicator. Give value or indicatorId').optional(),
      type: indicatorType('Indicator type to narrow the match.').optional(),
      owner: owner(true),
    })
    .refine((input) => (input.value === undefined) !== (input.indicatorId === undefined), {
      message: 'lookupIndicator: give exactly one of value or indicatorId',
    })
);
export type LookupIndicatorInput = z.infer<typeof LookupIndicatorInputSchema>;

export const CreateIndicatorInputSchema = lazySchema(() =>
  z
    .strictObject({
      type: indicatorType('Indicator type.'),
      value: text(
        INDICATOR_VALUE_MAX,
        "Indicator value: IP address, email address, host name, URL, one MD5/SHA1/SHA256 hash for File, 'ASN12345' for ASN, a CIDR block, or the subject, hashtag, mutex, registry key name, user agent or IT asset text."
      ),
      registryValueName: text(
        INDICATOR_VALUE_MAX,
        'Registry value name. Required for type Registry Key.'
      ).optional(),
      registryValueType: z
        .enum(REGISTRY_VALUE_TYPES)
        .optional()
        .describe('Registry value type. Required for type Registry Key.'),
      rating: z.number().min(0).max(5).optional().describe('Threat rating 0-5.'),
      confidence: z.number().int().min(0).max(100).optional().describe('Confidence 0-100.'),
      active: z.boolean().optional().describe('Whether the indicator is active.'),
      tags: tagList('Tag names, up to 1000.').optional(),
      attributes: z
        .array(
          z.strictObject({
            type: text(
              SHORT_TEXT_MAX,
              "Attribute type valid for the indicator type, for example 'Source'."
            ),
            value: text(ATTRIBUTE_VALUE_MAX, 'Attribute value.'),
            default: z.boolean().optional().describe('Make it the default attribute of its type.'),
          })
        )
        .max(LIST_MAX)
        .optional()
        .describe('Attributes to add, each {type, value, default}.'),
      description: text(
        ATTRIBUTE_VALUE_MAX,
        'Description, stored as the default Description attribute.'
      ).optional(),
      securityLabels: z
        .array(text(SHORT_TEXT_MAX, 'Security label name, for example TLP:AMBER.'))
        .max(LIST_MAX)
        .optional()
        .describe('Security label names.'),
      owner: owner(false),
    })
    .refine(
      (input) =>
        input.type === 'Registry Key'
          ? input.registryValueName !== undefined && input.registryValueType !== undefined
          : input.registryValueName === undefined && input.registryValueType === undefined,
      {
        message:
          'createIndicator: registryValueName and registryValueType are required for type Registry Key and refused for other types',
      }
    )
    .refine((input) => input.type !== 'File' || FILE_HASH.test(input.value), {
      message: 'createIndicator: a File value must be one MD5, SHA1 or SHA256 hex hash',
    })
);
export type CreateIndicatorInput = z.infer<typeof CreateIndicatorInputSchema>;

export const UpdateIndicatorInputSchema = lazySchema(() =>
  z
    .strictObject({
      indicatorId: idField('indicator'),
      rating: z.number().min(0).max(5).optional().describe('New threat rating 0-5.'),
      confidence: z.number().int().min(0).max(100).optional().describe('New confidence 0-100.'),
      active: z
        .boolean()
        .optional()
        .describe('New active status; an inactive indicator is not returned by lookups.'),
      falsePositiveFlag: z.boolean().optional().describe('Mark the indicator as a false positive.'),
      owner: owner(false),
    })
    .refine(atLeastOne(['rating', 'confidence', 'active', 'falsePositiveFlag']), {
      message:
        'updateIndicator: give at least one of rating, confidence, active or falsePositiveFlag',
    })
);
export type UpdateIndicatorInput = z.infer<typeof UpdateIndicatorInputSchema>;

export const ListIndicatorsInputSchema = lazySchema(() =>
  z.strictObject({
    type: indicatorType('Indicator type.').optional(),
    tag: text(TAG_MAX, 'Tag name.').optional(),
    tql: text(
      TQL_MAX,
      "TQL expression, for example 'rating > 3 AND confidence > 70'; combined with the other filters by AND."
    ).optional(),
    ...paging(),
    owner: owner(true),
  })
);
export type ListIndicatorsInput = z.infer<typeof ListIndicatorsInputSchema>;

export const TagIndicatorInputSchema = lazySchema(() =>
  z.strictObject({
    indicatorId: idField('indicator'),
    tags: tagList('Tag names to add, remove or set, 1-1000.').min(1),
    mode: z
      .enum(TAG_MODES)
      .optional()
      .describe('append (default) adds, delete removes, replace swaps all existing tags.'),
    owner: owner(false),
  })
);
export type TagIndicatorInput = z.infer<typeof TagIndicatorInputSchema>;

export const AddIndicatorAttributeInputSchema = lazySchema(() =>
  z.strictObject({
    indicatorId: idField('indicator'),
    type: text(SHORT_TEXT_MAX, "Attribute type, for example 'Source' or 'Description'."),
    value: text(
      ATTRIBUTE_VALUE_MAX,
      'Attribute value; each attribute type has its own size limit.'
    ),
    source: text(SHORT_TEXT_MAX, 'Source of the attribute.').optional(),
    default: z.boolean().optional().describe('Make it the default attribute of its type.'),
    owner: owner(false),
  })
);
export type AddIndicatorAttributeInput = z.infer<typeof AddIndicatorAttributeInputSchema>;

export const DeleteIndicatorInputSchema = lazySchema(() =>
  z.strictObject({ indicatorId: idField('indicator'), owner: owner(false) })
);
export type DeleteIndicatorInput = z.infer<typeof DeleteIndicatorInputSchema>;

// ---------- Groups ----------

export const CreateGroupInputSchema = lazySchema(() =>
  z
    .strictObject({
      type: z.enum(GROUP_TYPES).describe('Group type.'),
      name: text(GROUP_NAME_MAX, 'Group name, 1-500 characters.'),
      status: z
        .enum(GROUP_STATUSES)
        .optional()
        .describe(
          `Status, Incident and Event groups only. Incident: ${INCIDENT_STATUSES.join(
            ', '
          )}. Event: ${EVENT_STATUSES.join(', ')}.`
        ),
      eventDate: isoDate(
        'Event date (ISO 8601 with offset), Incident and Event groups only.'
      ).optional(),
      tags: tagList('Tag names, up to 1000.').optional(),
      owner: owner(false),
    })
    .refine(
      (input) =>
        input.type === 'Incident' ||
        input.type === 'Event' ||
        (input.status === undefined && input.eventDate === undefined),
      { message: 'createGroup: status and eventDate are only valid for Incident and Event groups' }
    )
);
export type CreateGroupInput = z.infer<typeof CreateGroupInputSchema>;

export const AssociateIndicatorToGroupInputSchema = lazySchema(() =>
  z.strictObject({
    groupId: idField('group'),
    indicatorId: idField('indicator'),
    owner: owner(false),
  })
);
export type AssociateIndicatorToGroupInput = z.infer<typeof AssociateIndicatorToGroupInputSchema>;

// ---------- Cases ----------

const caseStatus = () => z.enum(CASE_STATUSES).describe('Open or Closed.');
const caseSeverity = () => z.enum(CASE_SEVERITIES).describe('Low, Medium, High or Critical.');
const caseResolution = () => z.enum(CASE_RESOLUTIONS).describe('Case resolution.');
const caseDescription = () => text(CASE_DESCRIPTION_MAX, 'Description, up to 4000 characters.');

export const CreateCaseInputSchema = lazySchema(() =>
  z.strictObject({
    name: text(SHORT_TEXT_MAX, 'Case name, 1-255 characters.'),
    status: caseStatus(),
    severity: caseSeverity(),
    description: caseDescription().optional(),
    tags: tagList('Tag names, up to 1000.').optional(),
    resolution: caseResolution().optional(),
    assignee: newAssignee().optional(),
  })
);
export type CreateCaseInput = z.infer<typeof CreateCaseInputSchema>;

export const UpdateCaseInputSchema = lazySchema(() =>
  z
    .strictObject({
      caseId: idField('case'),
      name: text(SHORT_TEXT_MAX, 'New name.').optional(),
      status: caseStatus().optional(),
      severity: caseSeverity().optional(),
      resolution: caseResolution().optional(),
      description: caseDescription().optional(),
      assignee: changedAssignee().optional(),
    })
    .refine(atLeastOne(['name', 'status', 'severity', 'resolution', 'description', 'assignee']), {
      message:
        'updateCase: give at least one of name, status, severity, resolution, description or assignee',
    })
);
export type UpdateCaseInput = z.infer<typeof UpdateCaseInputSchema>;

export const GetCaseInputSchema = lazySchema(() => z.strictObject({ caseId: idField('case') }));
export type GetCaseInput = z.infer<typeof GetCaseInputSchema>;

export const ListCasesInputSchema = lazySchema(() =>
  z.strictObject({
    status: caseStatus().optional(),
    severity: caseSeverity().optional(),
    tag: text(TAG_MAX, 'Tag name.').optional(),
    assignee: text(SHORT_TEXT_MAX, 'Assignee user name.').optional(),
    tql: text(TQL_MAX, 'TQL expression; combined with the other filters by AND.').optional(),
    ...paging(),
  })
);
export type ListCasesInput = z.infer<typeof ListCasesInputSchema>;

export const AddCaseNoteInputSchema = lazySchema(() =>
  z.strictObject({
    caseId: idField('case'),
    text: text(NOTE_MAX, 'Note text, 1-65500 characters.'),
  })
);
export type AddCaseNoteInput = z.infer<typeof AddCaseNoteInputSchema>;

export const AddCaseArtifactInputSchema = lazySchema(() =>
  z.strictObject({
    caseId: idField('case'),
    type: text(
      ARTIFACT_TYPE_MAX,
      "Artifact type as the instance names it, for example 'Email Address', 'URL', 'Host' or 'File Hash'."
    ),
    summary: text(ARTIFACT_SUMMARY_MAX, 'Artifact value, 1-500 characters.'),
    source: text(ARTIFACT_SOURCE_MAX, 'Source, up to 100 characters.').optional(),
    note: text(NOTE_MAX, 'Note attached to the artifact.').optional(),
  })
);
export type AddCaseArtifactInput = z.infer<typeof AddCaseArtifactInputSchema>;

export const AddCaseTaskInputSchema = lazySchema(() =>
  z.strictObject({
    caseId: idField('case'),
    name: text(SHORT_TEXT_MAX, 'Task name, 1-255 characters.'),
    description: text(TASK_DESCRIPTION_MAX, 'Description, up to 1500 characters.').optional(),
    dueDate: isoDate('Due date, for example 2026-12-31T12:00:00Z.').optional(),
    required: z.boolean().optional().describe('Whether the task is required.'),
    assignee: newAssignee().optional(),
    status: z
      .enum(TASK_STATUSES)
      .optional()
      .describe('Pending, Open (default), Reopened or Closed.'),
    workflowPhase: z.number().int().min(0).max(127).optional().describe('Workflow phase 0-127.'),
    workflowStep: z.number().int().min(1).max(127).optional().describe('Workflow step 1-127.'),
  })
);
export type AddCaseTaskInput = z.infer<typeof AddCaseTaskInputSchema>;

export const UpdateTaskInputSchema = lazySchema(() =>
  z
    .strictObject({
      taskId: idField('task (from addCaseTask or getCase)'),
      status: z.enum(TASK_STATUSES).optional().describe('New status.'),
      assignee: changedAssignee().optional(),
      dueDate: isoDate('New due date.').optional(),
      required: z.boolean().optional().describe('Whether the task is required.'),
    })
    .refine(atLeastOne(['status', 'assignee', 'dueDate', 'required']), {
      message: 'updateTask: give at least one of status, assignee, dueDate or required',
    })
);
export type UpdateTaskInput = z.infer<typeof UpdateTaskInputSchema>;
