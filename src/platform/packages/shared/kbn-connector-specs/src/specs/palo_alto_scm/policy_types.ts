/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Input schemas of the security rule, URL category, quarantine, configuration push and
 * directory actions.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import {
  DEVICE_NAME_MAX,
  DEVICE_NAME_PATTERN,
  DEVICE_SERIAL_PATTERN,
  FOLDER_MAX,
  FOLDER_PATTERN,
  JOB_ID_MAX,
  JOB_ID_PATTERN,
  LARGE_LIST_MAX,
  LIST_MAX,
  LONG_TEXT_MAX,
  RULE_ACTIONS,
  RULE_POSITIONS,
  TEXT_MAX,
  URL_CATEGORY_TYPES,
  URL_ENTRY_MAX,
  USER_ATTRIBUTES,
  USER_MATCH_MODES,
} from './constants';
import { folderField, idField, nameField, pageFields } from './types';

const positionField = () =>
  z
    .enum(RULE_POSITIONS)
    .default('pre')
    .describe('Rulebase: pre (before local rules, default) or post.');

const textList = (description: string, itemMax = TEXT_MAX, max = LIST_MAX) =>
  z.array(z.string().trim().min(1).max(itemMax)).max(max).optional().describe(description);

const folderNames = () =>
  z.array(z.string().trim().min(1).max(FOLDER_MAX).regex(FOLDER_PATTERN)).max(LIST_MAX);

// ---- Security rules ----

export const ListSecurityRulesInputSchema = lazySchema(() =>
  z.strictObject({
    position: positionField(),
    folder: folderField(),
    name: z.string().trim().min(1).max(TEXT_MAX).optional().describe('Exact rule name to find.'),
    ...pageFields(),
  })
);
export type ListSecurityRulesInput = z.infer<typeof ListSecurityRulesInputSchema>;

/** A rule list the vendor requires; ["any"] matches all. */
const ruleList = (description: string) =>
  z
    .array(z.string().trim().min(1).max(TEXT_MAX))
    .min(1)
    .max(LIST_MAX)
    .describe(`${description}; ["any"] matches all.`);

const ruleFields = () => ({
  folder: folderField(),
  name: nameField(TEXT_MAX, 'Rule name, unique in the folder.'),
  description: z.string().max(LONG_TEXT_MAX).optional().describe('Description.'),
  action: z.enum(RULE_ACTIONS).describe('What the rule does with matching traffic.'),
  from: ruleList('Source zones'),
  to: ruleList('Destination zones'),
  source: ruleList('Source addresses or groups'),
  destination: ruleList('Destination addresses or groups'),
  sourceUser: ruleList('Source users or groups'),
  application: ruleList('Applications'),
  service: ruleList('Services'),
  category: ruleList('URL categories'),
  negateSource: z.boolean().optional().describe('Match every source except the listed ones.'),
  negateDestination: z
    .boolean()
    .optional()
    .describe('Match every destination except the listed ones.'),
  profileGroup: z
    .string()
    .trim()
    .min(1)
    .max(TEXT_MAX)
    .optional()
    .describe('Security profile group of the rule, for example best-practice.'),
  schedule: z.string().trim().min(1).max(TEXT_MAX).optional().describe('Schedule name.'),
  sourceHip: textList('Source Host Information Profiles.'),
  destinationHip: textList('Destination Host Information Profiles.'),
  tenantRestrictions: textList('Tenant restrictions.'),
  enabledDevices: z
    .array(z.string().trim().min(1).max(DEVICE_NAME_MAX).regex(DEVICE_NAME_PATTERN))
    .max(LIST_MAX)
    .optional()
    .describe(
      'Names of the devices the rule applies to. The vendor accepts it only on a disabled rule and not in the Prisma Access (Shared) folder.'
    ),
  tag: textList('Tag names.'),
  disabled: z.boolean().optional().describe('true creates the rule disabled.'),
  logSetting: z
    .string()
    .trim()
    .min(1)
    .max(TEXT_MAX)
    .optional()
    .describe('Log forwarding profile, for example Cortex Data Lake.'),
  logStart: z.boolean().optional().describe('Log at session start.'),
  logEnd: z.boolean().optional().describe('Log at session end.'),
});

export const CreateSecurityRuleInputSchema = lazySchema(() =>
  z.strictObject({ position: positionField(), ...ruleFields() })
);
export type CreateSecurityRuleInput = z.infer<typeof CreateSecurityRuleInputSchema>;

export const UpdateSecurityRuleInputSchema = lazySchema(() =>
  z.strictObject({
    id: idField('Security rule'),
    ...ruleFields(),
    disabled: z
      .boolean()
      .describe('true keeps or makes the rule disabled; false enables it. Send the current value.'),
  })
);
export type UpdateSecurityRuleInput = z.infer<typeof UpdateSecurityRuleInputSchema>;

// ---- URL categories ----

const urlCategoryFields = () => ({
  folder: folderField(),
  name: nameField(TEXT_MAX, 'Category name, unique in the folder.'),
  description: z.string().max(LONG_TEXT_MAX).optional().describe('Description.'),
  type: z
    .enum(URL_CATEGORY_TYPES)
    .default('URL List')
    .describe('URL List (URLs and domains, default) or Category Match (category names).'),
  list: textList(
    'URLs or domains, for example bad.example.com/path, or category names for Category Match.',
    URL_ENTRY_MAX,
    LARGE_LIST_MAX
  ),
});

export const CreateUrlCategoryInputSchema = lazySchema(() => z.strictObject(urlCategoryFields()));
export type CreateUrlCategoryInput = z.infer<typeof CreateUrlCategoryInputSchema>;

export const UpdateUrlCategoryInputSchema = lazySchema(() =>
  z.strictObject({
    id: idField('Custom URL category'),
    ...urlCategoryFields(),
    type: z
      .enum(URL_CATEGORY_TYPES)
      .describe(
        'URL List (URLs and domains) or Category Match. Send the current value to keep it.'
      ),
    list: z
      .array(z.string().trim().min(1).max(URL_ENTRY_MAX))
      .min(1)
      .max(LARGE_LIST_MAX)
      .describe('Every entry the category keeps, plus new ones. The vendor refuses an empty list.'),
  })
);
export type UpdateUrlCategoryInput = z.infer<typeof UpdateUrlCategoryInputSchema>;

export const ListCustomUrlCategoriesInputSchema = lazySchema(() =>
  z.strictObject({
    folder: folderField(),
    name: z
      .string()
      .trim()
      .min(1)
      .max(TEXT_MAX)
      .optional()
      .describe('Exact name; returns that one object instead of a page, 404 when none matches.'),
    ...pageFields(),
  })
);

export const ListUrlCategoriesInputSchema = lazySchema(() =>
  z.strictObject({ folder: folderField().optional() })
);
export type ListUrlCategoriesInput = z.infer<typeof ListUrlCategoriesInputSchema>;

// ---- Quarantined devices ----

const hostIdField = () =>
  z
    .string()
    .trim()
    .min(1)
    .max(TEXT_MAX)
    .describe('Host id of the endpoint as GlobalProtect reports it.');

const serialNumberField = () =>
  z.string().trim().min(1).max(TEXT_MAX).optional().describe('Serial number of the device.');

export const QuarantineHostInputSchema = lazySchema(() =>
  z.strictObject({ hostId: hostIdField(), serialNumber: serialNumberField() })
);
export type QuarantineHostInput = z.infer<typeof QuarantineHostInputSchema>;

export const ListQuarantinedDevicesInputSchema = lazySchema(() =>
  z.strictObject({ hostId: hostIdField().optional(), serialNumber: serialNumberField() })
);
export type ListQuarantinedDevicesInput = z.infer<typeof ListQuarantinedDevicesInputSchema>;

export const ReleaseQuarantinedHostInputSchema = lazySchema(() =>
  z.strictObject({ hostId: hostIdField() })
);
export type ReleaseQuarantinedHostInput = z.infer<typeof ReleaseQuarantinedHostInputSchema>;

// ---- Configuration operations ----

export const PushCandidateConfigInputSchema = lazySchema(() =>
  z.strictObject({
    folders: folderNames()
      .min(1)
      .describe('Folders to push, for example Mobile Users; All cannot be pushed.'),
    admin: z
      .array(z.string().trim().min(1).max(TEXT_MAX))
      .min(1)
      .max(LIST_MAX)
      .describe(
        'Push only the changes of these administrators or service accounts. For a service account, give its client ID: <name>@<tsg_id>.iam.panserviceaccount.com.'
      ),
    description: z.string().max(LONG_TEXT_MAX).optional().describe('Description of the push.'),
  })
);
export type PushCandidateConfigInput = z.infer<typeof PushCandidateConfigInputSchema>;

export const GetConfigJobInputSchema = lazySchema(() =>
  z.strictObject({
    jobId: z
      .string()
      .trim()
      .max(JOB_ID_MAX)
      .regex(JOB_ID_PATTERN)
      .describe('Job id, for example 115.'),
  })
);
export type GetConfigJobInput = z.infer<typeof GetConfigJobInputSchema>;

export const ListConfigVersionsInputSchema = lazySchema(() => z.strictObject(pageFields()));
export type PageInput = z.infer<typeof ListConfigVersionsInputSchema>;

export const RollbackRunningConfigInputSchema = lazySchema(() =>
  z.strictObject({
    version: z
      .number()
      .int()
      .min(1)
      .max(Number.MAX_SAFE_INTEGER)
      .describe('Configuration version to push, from listConfigVersions.'),
    containers: folderNames().optional().describe('Folders to restore.'),
    devices: z
      .array(z.string().regex(DEVICE_SERIAL_PATTERN).max(15))
      .max(LIST_MAX)
      .optional()
      .describe('Firewall serial numbers (14 or 15 digits) to restore.'),
  })
);
export type RollbackRunningConfigInput = z.infer<typeof RollbackRunningConfigInputSchema>;

export const ListFoldersInputSchema = lazySchema(() =>
  z.strictObject({
    name: z
      .string()
      .trim()
      .min(1)
      .max(TEXT_MAX)
      .optional()
      .describe('Exact folder name; an unknown name answers 404.'),
    ...pageFields(),
  })
);
export type ListFoldersInput = z.infer<typeof ListFoldersInputSchema>;

// ---- Directory users ----

export const GetUserInputSchema = lazySchema(() =>
  z.strictObject({
    domain: z
      .string()
      .trim()
      .min(1)
      .max(TEXT_MAX)
      .describe('Directory domain, for example example.com.'),
    attrName: z.enum(USER_ATTRIBUTES).describe('Attribute to match.'),
    attrValue: z
      .string()
      .trim()
      .min(1)
      .max(LONG_TEXT_MAX)
      .describe('Value to match, for example alice@example.com.'),
    match: z
      .enum(USER_MATCH_MODES)
      .default('equal')
      .describe('equal (exact, default) or textSearch.'),
    attrs: textList('Attributes to return; all when omitted.'),
    pageNum: z
      .number()
      .int()
      .min(1)
      .max(Number.MAX_SAFE_INTEGER)
      .optional()
      .describe('Page number, from 1. The response says how many matches remain.'),
    pageSz: z.number().int().min(1).max(1000).optional().describe('Users per page, up to 1000.'),
  })
);
export type GetUserInput = z.infer<typeof GetUserInputSchema>;
