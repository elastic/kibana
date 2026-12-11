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
  ALERT_TYPES,
  EPOCH_MAX,
  EVENT_TYPES,
  INCIDENT_FIELDS,
  INCIDENT_PAGE_SIZE_MAX,
  INCIDENT_SEVERITIES,
  INCIDENT_STATUSES,
  LIST_ID_MAX,
  OFFSET_MAX,
  PAGE_SIZE_DEFAULT,
  PAGE_SIZE_MAX,
  URL_LIST_TYPES,
  URLS_MAX,
} from './constants';

const text = (max: number) => z.string().trim().min(1).max(max);

const epochField = (what: string) =>
  z
    .number()
    .int()
    .min(0)
    .max(EPOCH_MAX)
    .optional()
    .describe(`${what} of the time range, Unix epoch seconds.`);

const queryField = (description: string) => text(1000).optional().describe(description);

const fieldsField = () =>
  text(500)
    .optional()
    .describe('Comma-separated field names to return, for example timestamp,user,alert_type.');

const limitField = (max: number) =>
  z.number().int().min(1).max(max).optional().describe(`Records per call, 1 to ${max}.`);

/** Page size of the alert, incident and event searches, with a default that fits the response limit. */
const searchLimitField = (max: number = PAGE_SIZE_MAX) =>
  z
    .number()
    .int()
    .min(1)
    .max(max)
    .default(PAGE_SIZE_DEFAULT)
    .describe(`Records per call, 1 to ${max}; default ${PAGE_SIZE_DEFAULT}.`);

/** Time range bounds of a search Netskope refuses without one; the handler fills the default. */
const defaultedStartField = (which: string) =>
  epochField('Start').describe(
    `Start of the time range, Unix epoch seconds. ${which} 24 hours before endTime.`
  );
const defaultedEndField = (which: string) =>
  epochField('End').describe(`End of the time range, Unix epoch seconds. ${which} now.`);

const offsetField = (name: string) =>
  z
    .number()
    .int()
    .min(0)
    .max(OFFSET_MAX)
    .optional()
    .describe(`Records to skip; add the page size to ${name} to read the next page.`);

const listIdField = () =>
  z.number().int().min(1).max(LIST_ID_MAX).describe('URL list id, from listUrlLists.');

interface TimeRange {
  startTime?: number;
  endTime?: number;
}
const endAfterStart = (input: TimeRange) =>
  input.startTime === undefined || input.endTime === undefined || input.endTime >= input.startTime;
const END_AFTER_START = { message: 'endTime must not be before startTime', path: ['endTime'] };

export const ListAlertsInputSchema = lazySchema(() =>
  z
    .strictObject({
      startTime: epochField('Start'),
      endTime: epochField('End'),
      alertType: z
        .enum(ALERT_TYPES)
        .optional()
        .describe('Only alerts of this type, for example dlp or malware.'),
      query: queryField(
        "Netskope query, for example user eq 'a@example.com'. Combined with alertType using and."
      ),
      fields: fieldsField(),
      limit: searchLimitField(),
      offset: offsetField('offset'),
    })
    .refine(endAfterStart, END_AFTER_START)
);
export type ListAlertsInput = z.infer<typeof ListAlertsInputSchema>;

export const ListIncidentsInputSchema = lazySchema(() =>
  z
    .strictObject({
      startTime: defaultedStartField('Default'),
      endTime: defaultedEndField('Default'),
      severity: z.enum(INCIDENT_SEVERITIES).optional().describe('Only incidents of this severity.'),
      status: z.enum(INCIDENT_STATUSES).optional().describe('Only incidents in this status.'),
      policy: text(256).optional().describe('Only incidents that matched this policy name.'),
      query: queryField('Extra Netskope query, combined with the other filters using and.'),
      limit: searchLimitField(INCIDENT_PAGE_SIZE_MAX),
      offset: offsetField('offset'),
    })
    .refine(endAfterStart, END_AFTER_START)
);
export type ListIncidentsInput = z.infer<typeof ListIncidentsInputSchema>;

const isIncidentValue = (field: (typeof INCIDENT_FIELDS)[number], value: string): boolean => {
  if (field === 'status') return (INCIDENT_STATUSES as readonly string[]).includes(value);
  if (field === 'severity') return (INCIDENT_SEVERITIES as readonly string[]).includes(value);
  return value === 'None' || z.email().safeParse(value).success;
};

export const UpdateIncidentInputSchema = lazySchema(() =>
  z
    .strictObject({
      incidentId: text(128).describe('object_id of the incident, from listIncidents.'),
      field: z.enum(INCIDENT_FIELDS).describe('Field to change.'),
      oldValue: text(320).describe(
        'Current value of the field, exactly as listIncidents shows it.'
      ),
      newValue: text(320).describe(
        'New value: status new, in_progress or resolved; severity Low, Medium or High; assignee an email or None.'
      ),
      user: text(320).describe(
        'Email address of the Netskope user making the change; Netskope refuses the update without it.'
      ),
    })
    .superRefine((input, refinement) => {
      for (const key of ['oldValue', 'newValue'] as const) {
        if (!isIncidentValue(input.field, input[key])) {
          refinement.addIssue({
            code: 'custom',
            path: [key],
            message: `${key} is not a valid ${input.field} value`,
          });
        }
      }
    })
);
export type UpdateIncidentInput = z.infer<typeof UpdateIncidentInputSchema>;

export const ListEventsInputSchema = lazySchema(() =>
  z
    .strictObject({
      eventType: z.enum(EVENT_TYPES).describe('Event type to search.'),
      startTime: defaultedStartField('For audit and infrastructure the default is'),
      endTime: defaultedEndField('For audit and infrastructure the default is'),
      query: queryField('Netskope query, for example app eq Dropbox. Not accepted for audit.'),
      auditType: text(128)
        .optional()
        .describe('Audit event type filter; only with eventType audit.'),
      fields: fieldsField(),
      limit: searchLimitField(),
      offset: offsetField('offset'),
    })
    .refine(endAfterStart, END_AFTER_START)
    .refine((input) => !(input.eventType === 'audit' && input.query !== undefined), {
      message: 'query is not accepted for audit events; use auditType',
      path: ['query'],
    })
    .refine((input) => input.eventType === 'audit' || input.auditType === undefined, {
      message: 'auditType is only accepted with eventType audit',
      path: ['auditType'],
    })
);
export type ListEventsInput = z.infer<typeof ListEventsInputSchema>;

export const ListUrlListsInputSchema = lazySchema(() =>
  z
    .strictObject({
      listId: listIdField().optional().describe('Read only this URL list.'),
      pending: z
        .enum(['0', '1'])
        .optional()
        .describe('1 for lists with changes not yet deployed, 0 for deployed lists only.'),
      field: text(64).optional().describe('Return only this attribute, for example name.'),
    })
    .refine((input) => input.listId === undefined || input.pending === undefined, {
      message: 'pending cannot be combined with listId',
      path: ['pending'],
    })
);
export type ListUrlListsInput = z.infer<typeof ListUrlListsInputSchema>;

const urlListChange = (minUrls: number, urlsDescription: string) =>
  z.strictObject({
    listId: listIdField(),
    urls: z.array(text(2048)).min(minUrls).max(URLS_MAX).describe(urlsDescription),
    name: text(256).describe('Current name of the list, from listUrlLists.'),
    type: z
      .enum(URL_LIST_TYPES)
      .describe('Current match type of the list (data.type), from listUrlLists.'),
  });

export const AppendToUrlListInputSchema = lazySchema(() =>
  urlListChange(1, 'URLs or domains to add, for example www.example.com or *.example.com.')
);
export type AppendToUrlListInput = z.infer<typeof AppendToUrlListInputSchema>;

export const UpdateUrlListInputSchema = lazySchema(() =>
  urlListChange(
    1,
    'The complete new set of entries, at least one; Netskope refuses an empty array.'
  )
);
export type UpdateUrlListInput = z.infer<typeof UpdateUrlListInputSchema>;

export const DeployUrlListsInputSchema = lazySchema(() => z.strictObject({}));

export const DeleteUrlListInputSchema = lazySchema(() => z.strictObject({ listId: listIdField() }));
export type DeleteUrlListInput = z.infer<typeof DeleteUrlListInputSchema>;

export const ListScimUsersInputSchema = lazySchema(() =>
  z.strictObject({
    filter: queryField('SCIM filter, for example userName eq "a@example.com".'),
    startIndex: z
      .number()
      .int()
      .min(1)
      .max(OFFSET_MAX)
      .optional()
      .describe('1-based index of the first user, default 1; add count to read the next page.'),
    count: limitField(PAGE_SIZE_MAX).describe(
      `The number of users to return, 1 to ${PAGE_SIZE_MAX}. Netskope applies it only together with startIndex, which the connector always sends.`
    ),
  })
);
export type ListScimUsersInput = z.infer<typeof ListScimUsersInputSchema>;

export const UpdateScimGroupMembershipInputSchema = lazySchema(() =>
  z.strictObject({
    groupId: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .regex(/^[A-Za-z0-9_-]+$/, 'groupId may contain only letters, digits, _ and -')
      .describe('SCIM group id.'),
    userId: text(128).describe('SCIM user id, from listScimUsers.'),
    operation: z
      .enum(['add', 'remove'])
      .describe('add puts the user in the group; remove takes the user out.'),
  })
);
export type UpdateScimGroupMembershipInput = z.infer<typeof UpdateScimGroupMembershipInputSchema>;
