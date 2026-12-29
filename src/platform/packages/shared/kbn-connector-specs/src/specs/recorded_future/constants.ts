/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export const RECORDED_FUTURE_CONNECTOR_TYPE_ID = '.recorded_future';

export const API_ORIGIN = 'https://api.recordedfuture.com';

export const INDICATOR_TYPES = ['ip', 'domain', 'url', 'hash', 'vulnerability'] as const;
export const DEFAULT_ENRICH_FIELDS = ['entity', 'risk', 'intelCard'] as const;

export const ALERT_REVIEW_STATUSES = [
  'New',
  'Resolved',
  'Pending',
  'Dismissed',
  'Flag for Tuning',
] as const;
export const SORT_DIRECTIONS = ['asc', 'desc'] as const;
/** The classic alert search reaches at most the first 1000 results (from plus limit). */
export const ALERT_SEARCH_WINDOW = 1000;
export const ALERT_SEARCH_DEFAULT_LIMIT = 10;
/**
 * Default response fields of the classic alert reads. hits and triggered_by are left out: one alert's
 * hits can exceed the 1 MB response limit of Kibana on its own, and its triggered_by can approach it.
 */
export const ALERT_SEARCH_DEFAULT_FIELDS = 'id,title,type,review,rule,url,log';
export const ALERT_GET_DEFAULT_FIELDS =
  'id,title,type,review,rule,url,log,ai_insights,enriched_entities,owner_organisation_details';

export const PLAYBOOK_ALERT_CATEGORIES = [
  'domain_abuse',
  'malicious_sites',
  'cyber_vulnerability',
  'code_repo_leakage',
  'third_party_risk',
  'identity_novel_exposures',
  'geopolitics_facility',
  'dark_web',
  'socmed_impersonation',
  'malware_report',
] as const;
export type PlaybookAlertCategory = (typeof PLAYBOOK_ALERT_CATEGORIES)[number];

/** The search spelling of a category mapped to its detail route segment. */
export const PLAYBOOK_ALERT_DETAIL_ROUTES: Record<PlaybookAlertCategory, string> = {
  domain_abuse: 'domain_abuse',
  malicious_sites: 'malicious_sites',
  cyber_vulnerability: 'vulnerability',
  code_repo_leakage: 'code_repo_leakage',
  third_party_risk: 'third_party_risk',
  identity_novel_exposures: 'identity_novel_exposures',
  geopolitics_facility: 'geopolitics_facility',
  dark_web: 'dark_web_brand',
  socmed_impersonation: 'social_media_impersonation',
  malware_report: 'malware_report',
};

/** The detail panels a category's route accepts, as the Playbook Alert API's OpenAPI document lists them. */
const STANDARD_PANELS = ['status', 'summary', 'log'] as const;
export const PLAYBOOK_ALERT_PANELS: Record<PlaybookAlertCategory, readonly string[]> = {
  domain_abuse: ['status', 'action', 'summary', 'dns', 'whois', 'log'],
  malicious_sites: ['status', 'action', 'summary', 'dns', 'whois', 'triage', 'log'],
  cyber_vulnerability: STANDARD_PANELS,
  code_repo_leakage: STANDARD_PANELS,
  third_party_risk: STANDARD_PANELS,
  identity_novel_exposures: STANDARD_PANELS,
  geopolitics_facility: ['status', 'summary', 'overview', 'events', 'log'],
  dark_web: ['status', 'summary', 'analysis_report', 'cached_content', 'triage', 'log'],
  socmed_impersonation: ['status', 'summary', 'triage', 'log'],
  malware_report: STANDARD_PANELS,
};
export const PLAYBOOK_ALERT_PANEL_NAMES = [
  'status',
  'summary',
  'log',
  'action',
  'dns',
  'whois',
  'triage',
  'overview',
  'events',
  'analysis_report',
  'cached_content',
] as const;

export const PLAYBOOK_ALERT_STATUSES = ['New', 'InProgress', 'Dismissed', 'Resolved'] as const;
export const PLAYBOOK_ALERT_PRIORITIES = ['High', 'Moderate', 'Informational'] as const;
export const PLAYBOOK_ALERT_ORDER_BY = ['created', 'modified'] as const;
export const PLAYBOOK_ALERT_REOPEN = ['Never', 'SignificantUpdates'] as const;

export const LIST_ENTITY_TYPES = [
  'IpAddress',
  'InternetDomainName',
  'Hash',
  'CyberVulnerability',
] as const;
export const LIST_TYPES = [
  'entity',
  'source',
  'text',
  'custom',
  'ip',
  'domain',
  'tech_stack',
  'industry',
  'brand',
  'partner',
  'industry_peer',
  'location',
  'supplier',
  'vulnerability',
  'company',
  'hash',
  'operation',
  'attacker',
  'target',
  'method',
  'executive',
] as const;
export const LIST_CONTEXT_MAX_CHARS = 10000;

export const DETECTION_RULE_TYPES = ['sigma', 'yara', 'snort'] as const;

export const IDENTITY_DOMAIN_TYPES = ['Email', 'Authorization'] as const;

export const ANALYST_NOTE_SERIALIZATIONS = ['id', 'min', 'full'] as const;

// ---- Sandbox ----------------------------------------------------------------------------------

export const SANDBOX_REGIONS = ['global', 'us', 'apj'] as const;
export type SandboxRegion = (typeof SANDBOX_REGIONS)[number];

/** The Sandbox API base of each documented region; every Sandbox path is relative to it. */
export const SANDBOX_API_BASES: Record<SandboxRegion, string> = {
  global: 'https://sandbox.recordedfuture.com/api/v0',
  us: 'https://us-sandbox.recordedfuture.com/api/v0',
  apj: 'https://apj-sandbox.recordedfuture.com/api/v0',
};

/**
 * Largest file sandboxSubmitFile accepts, once decoded. Recorded Future documents no file size
 * limit; the cap bounds the memory the upload takes in Kibana and matches the VirusTotal connector.
 */
export const SANDBOX_MAX_FILE_MB = 32;
export const SANDBOX_MAX_FILE_BYTES = SANDBOX_MAX_FILE_MB * 1024 * 1024;

/** Vendor limit: all user tags of one submission together take at most 1 KB. */
export const SANDBOX_USER_TAGS_MAX_BYTES = 1024;

export const SANDBOX_NETWORK_MODES = [
  'drop',
  'internet',
  'tor',
  'sim200',
  'sim404',
  'simnx',
  'vpn',
] as const;
export const SANDBOX_URL_KINDS = ['url', 'fetch'] as const;
export const SANDBOX_SUBSETS = ['owned', 'org', 'public'] as const;
export const SANDBOX_PAGE_MAX = 200;
