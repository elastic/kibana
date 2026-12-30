/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** Input schemas of the address, address group, tag and external dynamic list actions. */

import { z, lazySchema } from '@kbn/zod/v4';
import {
  ADDRESS_VALUE_MAX,
  DESCRIPTION_MAX,
  DYNAMIC_FILTER_MAX,
  EDL_RECURRENCES,
  EDL_TEXT_MAX,
  EDL_TIMED_RECURRENCES,
  EDL_TYPES,
  FOLDER_MAX,
  FOLDER_PATTERN,
  FQDN_MAX,
  FQDN_PATTERN,
  HOUR_PATTERN,
  LARGE_LIST_MAX,
  LIST_MAX,
  OBJECT_NAME_MAX,
  OBJECT_NAME_PATTERN,
  PAGE_LIMIT_MAX,
  PREDEFINED_EDL_TYPES,
  TAG_COLORS,
  TAG_NAME_MAX,
  TAGS_PER_OBJECT_MAX,
  TEXT_MAX,
  WEEK_DAYS,
} from './constants';

// ---- Shared fields ----

export const folderField = () =>
  z
    .string()
    .trim()
    .min(1)
    .max(FOLDER_MAX)
    .regex(FOLDER_PATTERN)
    .describe('Folder, for example Shared, Mobile Users or Remote Networks (see listFolders).');

/** Object ids are UUIDs; z.guid() also takes ids without the RFC variant bits. */
export const idField = (what: string) =>
  z.guid().max(36).describe(`${what} id (UUID) from the list action.`);

export const nameField = (max: number, description: string) =>
  z.string().trim().min(1).max(max).describe(description);

export const descriptionField = (max = DESCRIPTION_MAX) =>
  z.string().max(max).optional().describe('Description; omitted removes it on an update.');

export const tagsField = () =>
  z
    .array(z.string().trim().min(1).max(TAG_NAME_MAX))
    .max(TAGS_PER_OBJECT_MAX)
    .optional()
    .describe('Tag names.');

export const pageFields = () => ({
  limit: z
    .number()
    .int()
    .min(1)
    .max(PAGE_LIMIT_MAX)
    .optional()
    .describe('Items per page, up to 1000 (vendor default 200).'),
  offset: z
    .number()
    .int()
    .min(0)
    .max(Number.MAX_SAFE_INTEGER)
    .optional()
    .describe('Index of the first item; add limit to read the next page.'),
});

const nameFilter = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .optional()
    .describe('Exact name; returns that one object instead of a page, 404 when none matches.');

const listInput = (nameMax: number) =>
  lazySchema(() =>
    z.strictObject({
      folder: folderField(),
      name: nameFilter(nameMax),
      ...pageFields(),
    })
  );

export const IdInputSchema = (what: string) =>
  lazySchema(() => z.strictObject({ id: idField(what) }));
export type IdInput = z.infer<ReturnType<typeof IdInputSchema>>;

// ---- Addresses ----

const ADDRESS_VALUE_KEYS = ['ipNetmask', 'ipRange', 'ipWildcard', 'fqdn'] as const;

const addressFields = () => ({
  folder: folderField(),
  name: nameField(OBJECT_NAME_MAX, 'Address object name, unique in the folder.'),
  description: descriptionField(),
  tag: tagsField(),
  ipNetmask: z
    .string()
    .trim()
    .min(1)
    .max(ADDRESS_VALUE_MAX)
    .optional()
    .describe('IP address or CIDR, for example 192.0.2.10 or 10.0.0.0/24.'),
  ipRange: z
    .string()
    .trim()
    .min(1)
    .max(ADDRESS_VALUE_MAX)
    .optional()
    .describe('IP range, for example 192.0.2.10-192.0.2.20.'),
  ipWildcard: z
    .string()
    .trim()
    .min(1)
    .max(ADDRESS_VALUE_MAX)
    .optional()
    .describe('IP wildcard mask, for example 10.0.0.0/0.0.255.0.'),
  fqdn: z
    .string()
    .trim()
    .min(1)
    .max(FQDN_MAX)
    .regex(FQDN_PATTERN)
    .optional()
    .describe('Domain name, for example bad.example.com.'),
});

const oneAddressValue = (input: Partial<Record<(typeof ADDRESS_VALUE_KEYS)[number], string>>) =>
  ADDRESS_VALUE_KEYS.filter((key) => input[key] !== undefined).length === 1;

const ONE_VALUE = 'set exactly one of ipNetmask, ipRange, ipWildcard or fqdn.';

export const CreateAddressInputSchema = lazySchema(() =>
  z.strictObject(addressFields()).refine(oneAddressValue, {
    message: `createAddress: ${ONE_VALUE}`,
  })
);
export type CreateAddressInput = z.infer<typeof CreateAddressInputSchema>;

export const UpdateAddressInputSchema = lazySchema(() =>
  z.strictObject({ id: idField('Address'), ...addressFields() }).refine(oneAddressValue, {
    message: `updateAddress: ${ONE_VALUE}`,
  })
);
export type UpdateAddressInput = z.infer<typeof UpdateAddressInputSchema>;

export const ListAddressesInputSchema = listInput(OBJECT_NAME_MAX);
export type ListInput = z.infer<typeof ListAddressesInputSchema>;

// ---- Address groups ----

const memberNames = (description: string) =>
  z
    .array(z.string().trim().min(1).max(OBJECT_NAME_MAX))
    .max(LIST_MAX)
    .optional()
    .describe(description);

export const ListAddressGroupsInputSchema = listInput(OBJECT_NAME_MAX);

export const CreateAddressGroupInputSchema = lazySchema(() =>
  z
    .strictObject({
      folder: folderField(),
      name: z
        .string()
        .trim()
        .min(1)
        .max(OBJECT_NAME_MAX)
        .regex(OBJECT_NAME_PATTERN)
        .describe('Group name, unique in the folder.'),
      description: descriptionField(),
      tag: tagsField(),
      static: z
        .array(z.string().trim().min(1).max(OBJECT_NAME_MAX))
        .min(1)
        .max(LARGE_LIST_MAX)
        .optional()
        .describe('Static group: address or address group names.'),
      dynamicFilter: z
        .string()
        .trim()
        .min(1)
        .max(DYNAMIC_FILTER_MAX)
        .optional()
        .describe("Dynamic group: tag filter, for example 'malicious' and 'blocked'."),
    })
    .refine((input) => (input.static === undefined) !== (input.dynamicFilter === undefined), {
      message: 'createAddressGroup: set exactly one of static or dynamicFilter.',
    })
);
export type CreateAddressGroupInput = z.infer<typeof CreateAddressGroupInputSchema>;

export const UpdateAddressGroupInputSchema = lazySchema(() =>
  z
    .strictObject({
      id: idField('Address group'),
      addMembers: memberNames('Address or group names to add.'),
      removeMembers: memberNames('Address or group names to remove.'),
    })
    .refine((input) => (input.addMembers?.length ?? 0) + (input.removeMembers?.length ?? 0) > 0, {
      message: 'updateAddressGroup: set addMembers or removeMembers.',
    })
    .refine(
      (input) => !(input.addMembers ?? []).some((name) => input.removeMembers?.includes(name)),
      { message: 'updateAddressGroup: a name cannot be in both addMembers and removeMembers.' }
    )
);
export type UpdateAddressGroupInput = z.infer<typeof UpdateAddressGroupInputSchema>;

// ---- Tags ----

const tagFields = () => ({
  folder: folderField(),
  name: nameField(TAG_NAME_MAX, 'Tag name, unique in the folder.'),
  color: z.enum(TAG_COLORS).optional().describe('Tag colour, for example Red.'),
  comments: z.string().max(DESCRIPTION_MAX).optional().describe('Comments.'),
});

export const CreateTagInputSchema = lazySchema(() => z.strictObject(tagFields()));
export type CreateTagInput = z.infer<typeof CreateTagInputSchema>;

export const UpdateTagInputSchema = lazySchema(() =>
  z.strictObject({ id: idField('Tag'), ...tagFields() })
);
export type UpdateTagInput = z.infer<typeof UpdateTagInputSchema>;

export const ListTagsInputSchema = listInput(TAG_NAME_MAX);

// ---- External dynamic lists ----

const edlFields = () => ({
  folder: folderField(),
  name: z
    .string()
    .trim()
    .min(1)
    .max(OBJECT_NAME_MAX)
    .regex(OBJECT_NAME_PATTERN)
    .describe('List name, unique in the folder.'),
  type: z
    .enum(EDL_TYPES)
    .describe(
      'ip, domain or url for a feed you host; predefined_ip or predefined_url for a vendor list; imsi or imei for mobile ids.'
    ),
  url: z
    .string()
    .trim()
    .min(1)
    .max(EDL_TEXT_MAX)
    .describe('Feed URL, or the name of the predefined list.'),
  recurring: z
    .enum(EDL_RECURRENCES)
    .optional()
    .describe('Refresh schedule; required except for predefined lists.'),
  at: z
    .string()
    .regex(HOUR_PATTERN)
    .max(2)
    .optional()
    .describe('Refresh hour 00 to 23 for daily, weekly and monthly (default 00).'),
  dayOfWeek: z.enum(WEEK_DAYS).optional().describe('Day of a weekly refresh.'),
  dayOfMonth: z.number().int().min(1).max(31).optional().describe('Day of a monthly refresh.'),
  description: z.string().max(EDL_TEXT_MAX).optional().describe('Description.'),
  exceptionList: z
    .array(z.string().trim().min(1).max(EDL_TEXT_MAX))
    .max(LIST_MAX)
    .optional()
    .describe('Entries of the feed to ignore.'),
  certificateProfile: z
    .string()
    .trim()
    .min(1)
    .max(TEXT_MAX)
    .optional()
    .describe('Certificate profile that validates the feed server (not for predefined lists).'),
  expandDomain: z.boolean().optional().describe('Domain lists only: also match subdomains.'),
});

type EdlFields = z.infer<z.ZodObject<ReturnType<typeof edlFields>>>;

/** The schedule and type rules of the vendor's external dynamic list schema. */
const edlProblems = (input: EdlFields): string[] => {
  const problems: string[] = [];
  const predefined = PREDEFINED_EDL_TYPES.includes(input.type);
  if (predefined && input.recurring !== undefined)
    problems.push('recurring is not used for predefined lists');
  if (!predefined && input.recurring === undefined)
    problems.push(`recurring is required for type ${input.type}`);
  const timed = input.recurring !== undefined && EDL_TIMED_RECURRENCES.includes(input.recurring);
  if (input.at !== undefined && !timed) problems.push('at applies to daily, weekly and monthly');
  if ((input.recurring === 'weekly') !== (input.dayOfWeek !== undefined))
    problems.push('dayOfWeek is required for weekly and only for weekly');
  if ((input.recurring === 'monthly') !== (input.dayOfMonth !== undefined))
    problems.push('dayOfMonth is required for monthly and only for monthly');
  if (input.expandDomain !== undefined && input.type !== 'domain')
    problems.push('expandDomain applies to type domain only');
  if (input.certificateProfile !== undefined && predefined)
    problems.push('certificateProfile is not used for predefined lists');
  return problems;
};

const edlCheck =
  (action: string) =>
  (ctx: { value: EdlFields; issues: unknown[] }): void => {
    for (const problem of edlProblems(ctx.value)) {
      ctx.issues.push({ code: 'custom', input: ctx.value, message: `${action}: ${problem}.` });
    }
  };

export const CreateExternalDynamicListInputSchema = lazySchema(() =>
  z.strictObject(edlFields()).check(edlCheck('createExternalDynamicList'))
);
export type CreateExternalDynamicListInput = z.infer<typeof CreateExternalDynamicListInputSchema>;

export const UpdateExternalDynamicListInputSchema = lazySchema(() =>
  z
    .strictObject({ id: idField('External dynamic list'), ...edlFields() })
    .check(edlCheck('updateExternalDynamicList'))
);
export type UpdateExternalDynamicListInput = z.infer<typeof UpdateExternalDynamicListInputSchema>;

export const ListExternalDynamicListsInputSchema = listInput(OBJECT_NAME_MAX);
