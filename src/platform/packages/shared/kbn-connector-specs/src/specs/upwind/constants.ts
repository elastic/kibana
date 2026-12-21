/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export const UPWIND_CONNECTOR_TYPE_ID = '.upwind';
export const VENDOR = 'Upwind';

export const REGIONS = ['US', 'EU', 'ME'] as const;
export type Region = (typeof REGIONS)[number];
/** The regional API servers of the Upwind API; the first region is the default. */
export const REGION_SERVERS: Readonly<Record<Region, string>> = {
  US: 'https://api.upwind.io',
  EU: 'https://api.eu.upwind.io',
  ME: 'https://api.me.upwind.io',
};
export const DEFAULT_REGION: Region = 'US';
/**
 * One Upwind token endpoint serves every region; the audience names the API server of the region,
 * and Upwind refuses a token issued for another or no audience.
 */
export const TOKEN_URLS = {
  US: 'https://auth.upwind.io/oauth/token?audience=https://api.upwind.io',
  EU: 'https://auth.upwind.io/oauth/token?audience=https://api.eu.upwind.io',
  ME: 'https://auth.upwind.io/oauth/token?audience=https://api.me.upwind.io',
} as const satisfies Readonly<Record<Region, string>>;

/** Connector input-safety bounds (not vendor limits). */
export const ID_MAX = 128;
export const ORG_ID_MAX = 128;
export const SHORT_FILTER_MAX = 32;
export const FILTER_MAX = 128;
export const SORT_MAX = 64;
export const CURSOR_MAX = 2048;
export const CONDITIONS_MAX = 50;
export const CONDITION_VALUES_MAX = 1000;
export const CONDITION_VALUE_MAX = 1024;
export const ASSET_FIELD_MAX = 128;
export const CUSTOM_TAGS_MAX = 500;
export const TAG_PART_MAX = 256;
export const DATE_TIME_MAX = 64;
export const PAGE_MAX = 100_000;
/**
 * Threat events per page: a default page of 50 and a largest page of 100 (about 740 B per event) keep the
 * result small enough for an agent tool; the vendor accepts up to 1000.
 */
export const PER_PAGE_DEFAULT = 50;
export const PER_PAGE_MAX = 100;

/** Vendor limits (public specs). */
export const STORY_LIMIT_MAX = 100;
/** Sent when the caller sets no limit: a story with 30 detection IDs is about 2 KB. */
export const STORY_LIMIT_DEFAULT = 20;
export const ASSET_LIMIT_MAX = 200;
/** Below the vendor's 1000: a configuration finding is about 5 KB, and a response over 1 MiB fails. */
export const CONFIG_FINDING_LIMIT_MAX = 100;
/** Sent when the caller sets no limit: the vendor default page of 50 findings (about 260 KB) is too large for an agent tool result. */
export const CONFIG_FINDING_LIMIT_DEFAULT = 10;
export const SEARCH_LIMIT_MAX = 100;
/**
 * Below the vendor's 100 and its default of 50: a vulnerability finding is estimated at 4 to 10 KB from the
 * vendor spec, and an agent tool result of about 80 KB holds only about 8 to 20 of them.
 */
export const VULNERABILITY_LIMIT_MAX = 50;
export const VULNERABILITY_LIMIT_DEFAULT = 10;
export const STORY_REASON_MAX = 120;
export const INDICATORS_MAX = 1000;
export const INDICATOR_REASON_MAX = 256;
export const DETECTION_STATUSES = ['OPEN', 'ARCHIVED'] as const;

/** Page size of the indicator lookup before a create, and the most pages it reads. */
export const INDICATOR_LOOKUP_LIMIT = 100;
export const INDICATOR_LOOKUP_MAX_PAGES = 12;

export const STORY_FIELDS = ['severity', 'status', 'create_time', 'update_time'] as const;
export const STORY_OPERATORS = ['eq', 'in', 'gte', 'lte'] as const;
export const STORY_SORTS = [
  'update_time',
  'update_time:asc',
  'update_time:desc',
  'create_time',
  'create_time:asc',
  'create_time:desc',
] as const;

export const ASSET_OPERATORS = ['eq', 'in', 'gt', 'gte', 'lt', 'lte', 'contains'] as const;

export const CONFIG_FINDING_FIELDS = [
  'status',
  'severity',
  'evaluation_time',
  'first_seen_time',
  'upwind_asset_id',
  'resource_name',
  'rule_title',
  'rule_id',
  'framework_id',
  'framework_title',
  'cloud_account_tags',
  'cloud_provider',
] as const;
export const EQ_IN_GT_LT = ['eq', 'in', 'gt', 'lt'] as const;

export const VULNERABILITY_FIELDS = [
  'cve_id',
  'severity',
  'epss_severity',
  'cluster_id',
  'namespace',
  'cloud_account_id',
  'cloud_organization_id',
  'cloud_organization_unit_id',
  'image_name',
  'upwind_asset_id',
  'known_exploit_sources',
  'resource_type',
  'resource_tags',
  'package_in_use',
  'has_exploitable_functions_in_use',
  'exploitable',
  'fix_available',
  'ingress_active_communication',
  'internet_exposure',
  'internet_exposure_type',
  'first_seen_time',
  'resource_id',
  'endpoint_id',
  'layer_index',
  'image_digest',
  'package_name',
  'cve_name',
  'resource_name',
  'is_disputed_cve',
  'is_upwind_vulnerability',
  'scan_at_stage',
  'registry',
  'registry_type',
  'repository',
  'registry_region',
  'layer_type',
  'package_manager',
  'package_manager_type',
  'active_kernel',
  'high_privileged',
  'sensitive_data',
  'has_ticket',
  'resource_location',
  'custom_labels',
  'package_license',
  'os_lifecycle_status',
  'package_lifecycle_status',
  'cve_published_year',
  'source',
  'sla_id',
  'sla_status',
] as const;
export const VULNERABILITY_OPERATORS = ['eq', 'in', 'like', 'gte', 'lte'] as const;

export const API_ENDPOINT_FIELDS = [
  'method',
  'authentication_state',
  'cloud_account_id',
  'cloud_provider',
  'resource_type',
  'cloud_organization_id',
  'cloud_organization_unit_id',
  'upwind_asset_id',
  'domain',
  'cluster_id',
  'namespace',
  'has_internet_ingress',
  'has_vulnerability',
  'has_sensitive_data',
  'first_seen_time',
  'last_seen_time',
] as const;

export const ASM_FIELDS = [
  'id',
  'playbook_id',
  'type',
  'impact_level',
  'mode',
  'first_seen_time',
  'last_evaluation_time',
  'upwind_asset_id',
  'resource_kind',
  'resource_region',
  'cloud_provider',
  'cloud_account_id',
  'cloud_organization_id',
  'cloud_organization_unit_id',
  'domains',
  'api_endpoint_id',
  'endpoint_http_method',
  'endpoint_uri',
] as const;

export const INDICATOR_FIELDS = ['hash', 'hash_type', 'action', 'create_time'] as const;

export const POLICY_FIELDS = [
  'name',
  'policy_id',
  'source_type',
  'severity',
  'is_enabled',
  'creator_id',
  'last_modifier_id',
  'create_time',
  'update_time',
] as const;
export const POLICY_OPERATORS = ['eq', 'in', 'gte', 'lte', 'like'] as const;
