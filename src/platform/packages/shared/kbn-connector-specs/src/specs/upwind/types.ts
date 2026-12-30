/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { idProblem } from './client';
import {
  API_ENDPOINT_FIELDS,
  ASM_FIELDS,
  ASSET_FIELD_MAX,
  ASSET_LIMIT_MAX,
  ASSET_OPERATORS,
  CONDITION_VALUE_MAX,
  CONDITION_VALUES_MAX,
  CONDITIONS_MAX,
  CONFIG_FINDING_FIELDS,
  CONFIG_FINDING_LIMIT_DEFAULT,
  CONFIG_FINDING_LIMIT_MAX,
  CURSOR_MAX,
  CUSTOM_TAGS_MAX,
  DATE_TIME_MAX,
  DETECTION_STATUSES,
  EQ_IN_GT_LT,
  FILTER_MAX,
  ID_MAX,
  INDICATOR_FIELDS,
  INDICATOR_REASON_MAX,
  INDICATORS_MAX,
  PAGE_MAX,
  PER_PAGE_DEFAULT,
  PER_PAGE_MAX,
  POLICY_FIELDS,
  POLICY_OPERATORS,
  SEARCH_LIMIT_MAX,
  SHORT_FILTER_MAX,
  SORT_MAX,
  STORY_FIELDS,
  STORY_LIMIT_DEFAULT,
  STORY_LIMIT_MAX,
  STORY_OPERATORS,
  STORY_REASON_MAX,
  STORY_SORTS,
  TAG_PART_MAX,
  VULNERABILITY_FIELDS,
  VULNERABILITY_LIMIT_DEFAULT,
  VULNERABILITY_LIMIT_MAX,
  VULNERABILITY_OPERATORS,
} from './constants';

/** An identifier placed in a URL path or a request body: trimmed first, then checked. */
const idSchema = (what: string) =>
  z
    .string()
    .trim()
    .min(1, { message: `${what} must not be blank` })
    .max(ID_MAX)
    .superRefine((value, refinement) => {
      const problem = idProblem(value);
      if (problem) refinement.addIssue({ code: 'custom', message: `${what} ${problem}` });
    });

/** A trimmed optional filter value; a blank value is rejected rather than sent. */
const filter = (max: number) =>
  z.string().trim().min(1, { message: 'must not be blank; leave the field out instead' }).max(max);

const dateTime = (what: string) =>
  z.iso
    .datetime({ offset: true })
    .max(DATE_TIME_MAX)
    .describe(`${what} (ISO 8601 date-time, for example 2026-11-01T00:00:00Z)`);

const conditionValue = () =>
  z.union([
    z.string().max(CONDITION_VALUE_MAX),
    z.number().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER),
    z.boolean(),
  ]);

/** A search condition {field, operator, value[]} with the vendor's field and operator lists. */
const condition = <F extends z.ZodType, O extends z.ZodType>(field: F, operator: O) =>
  z
    .object({
      field: field.description ? field : field.describe('Field to filter on'),
      operator: operator.describe('Comparison operator'),
      value: z
        .array(conditionValue())
        .min(1, { message: 'value must list at least one value; Upwind refuses an empty list' })
        .max(CONDITION_VALUES_MAX)
        .describe(
          'Values to compare with, at least one; one value for eq, gt, lt, several for in. Some fields are case-sensitive, so use the case the results show; a value that matches nothing returns no results, not an error'
        ),
    })
    .strict();

const conditions = <F extends z.ZodType, O extends z.ZodType>(field: F, operator: O) =>
  z.array(condition(field, operator)).max(CONDITIONS_MAX);

const limit = (max: number, fallback: number) =>
  z
    .number()
    .int()
    .min(1)
    .max(max)
    .optional()
    .describe(`Page size, 1 to ${max} (default ${fallback})`);

/** A page size the connector sends itself when the caller leaves it out. */
const limitWithDefault = (max: number, fallback: number) =>
  z
    .number()
    .int()
    .min(1)
    .max(max)
    .default(fallback)
    .describe(`Page size, 1 to ${max} (default ${fallback})`);

const cursor = () =>
  z
    .string()
    .trim()
    .min(1)
    .max(CURSOR_MAX)
    .optional()
    .describe('metadata.next_cursor of the previous page; leave out for the first page');

const sortExpression = (fields?: string) =>
  z
    .string()
    .trim()
    .min(1)
    .max(SORT_MAX)
    .optional()
    .describe(
      fields
        ? `Sort expression: field, field:asc or field:desc, several separated by commas. Fields: ${fields}`
        : 'Sort expression: field, field:asc or field:desc, for example first_seen_time:desc'
    );

const timeFilters = {
  minFirstSeenTime: lazySchema(() => dateTime('Earliest first-seen time').optional()),
  maxFirstSeenTime: lazySchema(() => dateTime('Latest first-seen time').optional()),
  minLastSeenTime: lazySchema(() => dateTime('Earliest last-seen time').optional()),
  maxLastSeenTime: lazySchema(() => dateTime('Latest last-seen time').optional()),
};

export const ListDetectionsInputSchema = lazySchema(() =>
  z
    .object({
      status: z
        .array(z.enum(DETECTION_STATUSES))
        .min(1)
        .max(DETECTION_STATUSES.length)
        .optional()
        .describe('Statuses to return; default OPEN only. ["OPEN","ARCHIVED"] includes archived'),
      severity: filter(SHORT_FILTER_MAX).optional().describe('LOW, MEDIUM, HIGH or CRITICAL'),
      type: filter(FILTER_MAX).optional().describe('Detection type'),
      category: filter(SHORT_FILTER_MAX).optional().describe('NETWORK, PROCESS or CLOUD_LOGS'),
      upwindAssetId: filter(FILTER_MAX)
        .optional()
        .describe('Upwind asset ID of the affected resource'),
      cloudProvider: filter(SHORT_FILTER_MAX)
        .optional()
        .describe('Cloud provider, for example AWS, GCP, AZURE, ORACLE'),
      ...timeFilters,
    })
    .strict()
);
export type ListDetectionsInput = z.infer<typeof ListDetectionsInputSchema>;

export const DetectionIdInputSchema = lazySchema(() =>
  z
    .object({ detectionId: idSchema('detectionId').describe('Detection ID or threat event ID') })
    .strict()
);
export type DetectionIdInput = z.infer<typeof DetectionIdInputSchema>;

export const ListThreatEventsInputSchema = lazySchema(() =>
  z
    .object({
      page: z
        .number()
        .int()
        .min(1)
        .max(PAGE_MAX)
        .optional()
        .describe(`Page number, 1 to ${PAGE_MAX} (default 1)`),
      perPage: z
        .number()
        .int()
        .min(1)
        .max(PER_PAGE_MAX)
        .default(PER_PAGE_DEFAULT)
        .describe(`Events per page, 1 to ${PER_PAGE_MAX} (default ${PER_PAGE_DEFAULT})`),
      cloudAccountId: filter(FILTER_MAX).optional().describe('Cloud account ID'),
      category: filter(SHORT_FILTER_MAX).optional().describe('NETWORK, PROCESS or CLOUD_LOGS'),
      severity: filter(SHORT_FILTER_MAX).optional().describe('LOW, MEDIUM, HIGH or CRITICAL'),
      upwindAssetId: filter(FILTER_MAX)
        .optional()
        .describe('Upwind asset ID of the affected resource'),
      ...timeFilters,
    })
    .strict()
);
export type ListThreatEventsInput = z.infer<typeof ListThreatEventsInputSchema>;

export const SearchStoriesInputSchema = lazySchema(() =>
  z
    .object({
      conditions: conditions(z.enum(STORY_FIELDS), z.enum(STORY_OPERATORS))
        .min(1)
        .describe(
          'At least one condition. Fields: severity (CRITICAL, HIGH, MEDIUM, LOW, INFO; any case), status (OPEN, ARCHIVED; any case), create_time, update_time; operators eq, in, gte, lte'
        ),
      limit: limitWithDefault(STORY_LIMIT_MAX, STORY_LIMIT_DEFAULT),
      cursor: cursor(),
      sort: z.enum(STORY_SORTS).optional().describe('Sort order (default update_time:asc)'),
    })
    .strict()
);
export type SearchStoriesInput = z.infer<typeof SearchStoriesInputSchema>;

export const StoryIdInputSchema = lazySchema(() =>
  z.object({ storyId: idSchema('storyId').describe('Story ID') }).strict()
);
export type StoryIdInput = z.infer<typeof StoryIdInputSchema>;

export const UpdateStoryInputSchema = lazySchema(() =>
  z
    .object({
      storyId: idSchema('storyId').describe('Story ID'),
      status: z.enum(['OPEN', 'ARCHIVE']).describe('ARCHIVE to archive, OPEN to reopen'),
      statusReason: z
        .string()
        .trim()
        .min(1)
        .max(STORY_REASON_MAX)
        .optional()
        .describe('Reason for archiving, up to 120 characters; required with ARCHIVE only'),
      detectionsAction: z
        .enum(['ARCHIVE', 'KEEP'])
        .optional()
        .describe(
          'ARCHIVE also archives linked detections, KEEP leaves them; required with ARCHIVE only'
        ),
    })
    .strict()
    .superRefine((input, refinement) => {
      if (input.status === 'ARCHIVE') {
        if (input.statusReason === undefined) {
          refinement.addIssue({
            code: 'custom',
            path: ['statusReason'],
            message: 'statusReason is required with status ARCHIVE',
          });
        }
        if (input.detectionsAction === undefined) {
          refinement.addIssue({
            code: 'custom',
            path: ['detectionsAction'],
            message: 'detectionsAction is required with status ARCHIVE',
          });
        }
        return;
      }
      for (const key of ['statusReason', 'detectionsAction'] as const) {
        if (input[key] !== undefined) {
          refinement.addIssue({
            code: 'custom',
            path: [key],
            message: `${key} is not allowed with status OPEN`,
          });
        }
      }
    })
);
export type UpdateStoryInput = z.infer<typeof UpdateStoryInputSchema>;

export const AssetIdInputSchema = lazySchema(() =>
  z
    .object({
      assetId: idSchema('assetId').describe(
        'Upwind asset ID, for example resource.upwind_asset_id of a detection'
      ),
    })
    .strict()
);
export type AssetIdInput = z.infer<typeof AssetIdInputSchema>;

export const SearchAssetsInputSchema = lazySchema(() =>
  z
    .object({
      conditions: conditions(
        z
          .string()
          .trim()
          .min(1)
          .max(ASSET_FIELD_MAX)
          .describe(
            'Asset attribute, for example id, name, resource_type, cloud_provider (lowercase values such as aws)'
          ),
        z.enum(ASSET_OPERATORS)
      )
        .min(1)
        .describe('At least one condition; operators eq, in, gt, gte, lt, lte, contains'),
      limit: limit(ASSET_LIMIT_MAX, 20),
      cursor: cursor(),
    })
    .strict()
);
export type SearchAssetsInput = z.infer<typeof SearchAssetsInputSchema>;

export const UpdateAssetInputSchema = lazySchema(() =>
  z
    .object({
      assetId: idSchema('assetId').describe('Upwind asset ID'),
      customTags: z
        .array(
          z
            .object({
              key: z.string().trim().min(1).max(TAG_PART_MAX).describe('Tag key'),
              value: z.string().trim().min(1).max(TAG_PART_MAX).describe('Tag value'),
            })
            .strict()
        )
        .max(CUSTOM_TAGS_MAX)
        .describe(
          'The full list of custom tags to keep; it replaces every existing custom tag ([] removes all)'
        ),
    })
    .strict()
);
export type UpdateAssetInput = z.infer<typeof UpdateAssetInputSchema>;

const findingSearch = <F extends z.ZodType, O extends z.ZodType>(
  field: F,
  operator: O,
  max: number,
  fieldsText: string,
  required: boolean,
  sortFields?: string
) =>
  z
    .object({
      conditions: required
        ? conditions(field, operator).min(1).describe(`At least one condition. ${fieldsText}`)
        : conditions(field, operator)
            .optional()
            .describe(`Leave out to match everything. ${fieldsText}`),
      limit: limit(max, 50),
      cursor: cursor(),
      sort: sortExpression(sortFields),
    })
    .strict();

export const SearchConfigurationFindingsInputSchema = lazySchema(() =>
  findingSearch(
    z.enum(CONFIG_FINDING_FIELDS),
    z.enum(EQ_IN_GT_LT),
    CONFIG_FINDING_LIMIT_MAX,
    'Fields: status (pass, fail), severity (low, medium, high, critical), upwind_asset_id, framework_id, framework_title, rule_id, rule_title, resource_name, cloud_provider, cloud_account_tags (key=value), evaluation_time, first_seen_time; operators eq, in, gt, lt',
    true
  ).extend({ limit: limitWithDefault(CONFIG_FINDING_LIMIT_MAX, CONFIG_FINDING_LIMIT_DEFAULT) })
);
export type SearchConfigurationFindingsInput = z.infer<
  typeof SearchConfigurationFindingsInputSchema
>;

export const FindingIdInputSchema = lazySchema(() =>
  z.object({ findingId: idSchema('findingId').describe('Finding ID') }).strict()
);
export type FindingIdInput = z.infer<typeof FindingIdInputSchema>;

export const SearchVulnerabilityFindingsInputSchema = lazySchema(() =>
  findingSearch(
    z.enum(VULNERABILITY_FIELDS),
    z.enum(VULNERABILITY_OPERATORS),
    VULNERABILITY_LIMIT_MAX,
    'Common fields: cve_id, severity, epss_severity, upwind_asset_id, exploitable, fix_available, internet_exposure, package_name, image_name, resource_type, first_seen_time, sla_status; values are lower case, for example severity critical or high; operators eq, in, like, gte, lte',
    false,
    'severity, epss_severity, first_seen_time (default first_seen_time:asc)'
  ).extend({ limit: limitWithDefault(VULNERABILITY_LIMIT_MAX, VULNERABILITY_LIMIT_DEFAULT) })
);
export type SearchVulnerabilityFindingsInput = z.infer<
  typeof SearchVulnerabilityFindingsInputSchema
>;

export const SearchApiEndpointsInputSchema = lazySchema(() =>
  findingSearch(
    z.enum(API_ENDPOINT_FIELDS),
    z.enum(EQ_IN_GT_LT),
    SEARCH_LIMIT_MAX,
    'Fields: method, domain, authentication_state, has_internet_ingress, has_vulnerability, has_sensitive_data, upwind_asset_id, cloud_account_id, cloud_provider, cluster_id, namespace, first_seen_time, last_seen_time; method and cloud_provider values are upper case (GET, AWS); operators eq, in, gt, lt',
    false,
    'first_seen_time, last_seen_time, last_24h_request_count'
  )
);
export type SearchApiEndpointsInput = z.infer<typeof SearchApiEndpointsInputSchema>;

export const SearchAsmFindingsInputSchema = lazySchema(() =>
  findingSearch(
    z.enum(ASM_FIELDS),
    z.enum(EQ_IN_GT_LT),
    SEARCH_LIMIT_MAX,
    'Fields: id, type (api, cloud_exposure), impact_level (exposure levels such as public_exposure, not severities such as high), mode (for example read), upwind_asset_id, cloud_provider, cloud_account_id, domains, api_endpoint_id, endpoint_uri and more; first_seen_time and last_evaluation_time take gt or lt, other fields eq or in. Upwind refuses an unsupported value with a 400 that names the field',
    false,
    'impact_level, mode, first_seen_time, last_evaluation_time'
  )
);
export type SearchAsmFindingsInput = z.infer<typeof SearchAsmFindingsInputSchema>;

const SHA1 = /^[0-9a-fA-F]{40}$/;

export const CreateMalwareIndicatorsInputSchema = lazySchema(() =>
  z
    .object({
      indicators: z
        .array(
          z
            .object({
              hash: z
                .string()
                .trim()
                .length(40)
                .regex(SHA1, {
                  message: 'hash must be a SHA-1 hex digest (40 hexadecimal characters)',
                })
                .describe('SHA-1 file hash (40 hex characters)'),
              action: z
                .enum(['allow', 'detect'])
                .describe('allow: always clean; detect: always malicious'),
              reason: filter(INDICATOR_REASON_MAX)
                .optional()
                .describe('Why the indicator is added, up to 256 characters'),
            })
            .strict()
        )
        .min(1)
        .max(INDICATORS_MAX)
        .superRefine((items, refinement) => {
          const seen = new Set<string>();
          for (const { hash } of items) {
            const key = hash.toLowerCase();
            if (seen.has(key)) {
              refinement.addIssue({
                code: 'custom',
                message: `hash ${hash} is listed more than once`,
              });
            }
            seen.add(key);
          }
        })
        .describe('1 to 1000 indicators, each hash once'),
    })
    .strict()
);
export type CreateMalwareIndicatorsInput = z.infer<typeof CreateMalwareIndicatorsInputSchema>;

export const SearchMalwareIndicatorsInputSchema = lazySchema(() =>
  z
    .object({
      conditions: conditions(z.enum(INDICATOR_FIELDS), z.enum(EQ_IN_GT_LT))
        .optional()
        .describe(
          'Leave out to match everything. Fields: hash, hash_type, action (allow, detect) with eq or in; create_time with gt or lt'
        ),
      limit: limit(SEARCH_LIMIT_MAX, 50),
      cursor: cursor(),
    })
    .strict()
);
export type SearchMalwareIndicatorsInput = z.infer<typeof SearchMalwareIndicatorsInputSchema>;

export const ListPoliciesInputSchema = lazySchema(() =>
  findingSearch(
    z.enum(POLICY_FIELDS),
    z.enum(POLICY_OPERATORS),
    SEARCH_LIMIT_MAX,
    'Fields: name, policy_id, source_type (cloud_logs, sensor, k8s_audit_logs), severity (low, medium, high, critical), is_enabled, creator_id, last_modifier_id, create_time, update_time; operators eq, in, gte, lte, like',
    false,
    'name, severity, create_time, update_time (default create_time:asc)'
  )
);
export type ListPoliciesInput = z.infer<typeof ListPoliciesInputSchema>;

export const UpdatePolicyInputSchema = lazySchema(() =>
  z
    .object({
      policyId: idSchema('policyId').describe('policy_id from listPolicies'),
      isEnabled: z.boolean().describe('true enables the policy, false disables it'),
    })
    .strict()
);
export type UpdatePolicyInput = z.infer<typeof UpdatePolicyInputSchema>;
