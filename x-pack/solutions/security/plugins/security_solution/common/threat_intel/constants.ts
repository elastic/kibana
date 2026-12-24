/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const THREAT_REPORTS_INDEX = '.kibana-threat-reports' as const;
/** Wildcard omits dash so `.kibana-threat-reports` matches (not only suffixed indices). */
export const THREAT_REPORTS_INDEX_PATTERN = '.kibana-threat-reports*' as const;
export const THREAT_INTEL_SOURCES_INDEX = '.kibana-threat-intel-sources' as const;
/**
 * Outside `.kibana-`, unlike the two above, because a Detection Engine Indicator Match
 * rule has to read it as the rule's own API key. The built-in `viewer` role grants read
 * on everything that does not start with a dot, plus a hand-maintained list of dotted
 * exceptions (`.lists-*`, `.alerts*`, `.siem-signals*`, `.entities.*`). Nothing under
 * `.kibana-` is on that list, and adding one would widen the grant well past this
 * feature, so `.kibana-threat-intel-indicators` returned a security_exception to the one
 * consumer it exists for.
 *
 * `ReservedRolesStore` grants `.threat-intel-indicators-*`. That pattern requires the
 * hyphen, so it covers the per-space filtered aliases and never this bare index, which
 * carries every space's candidates at every confidence level.
 *
 * Reports and sources stay under `.kibana-`: only the internal user touches them. Feed
 * URLs are resolved from the code catalog and are not stored in the sources index.
 */
export const THREAT_INTEL_INDICATORS_INDEX = '.threat-intel-indicators' as const;
export const INDICATOR_REFERENCE_PREFIX = 'threat-report:' as const;

export const THREAT_INTEL_API_BASE = '/internal/threat_intel' as const;

export const CREATE_THREAT_REPORT_API_PATH =
  `${THREAT_INTEL_API_BASE}/create_threat_report` as const;
export const ATTRIBUTE_ALERTS_EVIDENCE_API_PATH =
  `${THREAT_INTEL_API_BASE}/attribute_alerts_evidence` as const;
export const PERSIST_REPORT_FIELDS_API_PATH =
  `${THREAT_INTEL_API_BASE}/persist_report_fields` as const;
export const INGEST_THREAT_REPORT_API_PATH =
  `${THREAT_INTEL_API_BASE}/ingest_threat_report` as const;
export const EXTRACT_IOCS_API_PATH = `${THREAT_INTEL_API_BASE}/extract_iocs` as const;
export const ENRICH_REPORT_CORE_API_PATH = `${THREAT_INTEL_API_BASE}/enrich_report_core` as const;
export const EXTRACT_DIAMOND_API_PATH = `${THREAT_INTEL_API_BASE}/extract_diamond` as const;
export const ASSESS_RELEVANCE_API_PATH = `${THREAT_INTEL_API_BASE}/assess_relevance` as const;
export const ENRICH_TAXONOMY_API_PATH = `${THREAT_INTEL_API_BASE}/enrich_taxonomy` as const;
export const CLASSIFY_SEVERITY_API_PATH = `${THREAT_INTEL_API_BASE}/classify_severity` as const;
export const LIST_SOURCES_API_PATH = `${THREAT_INTEL_API_BASE}/sources/list` as const;
// The approved catalog is fixed: the only mutation is toggling `enabled` on an
// existing source via PATCH, so there is no create-source path.
export const SOURCE_BY_ID_API_PATH = `${THREAT_INTEL_API_BASE}/sources/{sourceId}` as const;

export const FIND_THREAT_REPORTS_API_PATH = `${THREAT_INTEL_API_BASE}/reports` as const;
export const GET_THREAT_REPORT_API_PATH = `${THREAT_INTEL_API_BASE}/reports/{reportId}` as const;
export const READINESS_API_PATH = `${THREAT_INTEL_API_BASE}/readiness` as const;

/**
 * Text-embedding endpoint backing the `semantic_text` Diamond summary fields in
 * the reports mapping. This is not the chat model that performs Diamond
 * extraction (that one resolves through the AlertZero Frontier tier).
 */
export const DIAMOND_SUMMARY_EMBEDDING_INFERENCE_ID = '.jina-embeddings-v5-text-small' as const;

/** Visible from every space (seed catalog). */
export const GLOBAL_SPACE_ID = '*' as const;

/**
 * Upper bound for user-supplied URLs on HTTP routes. `schema.uri()` validates
 * format but carries no length bound, so without this a URL could grow to the
 * body cap. Enforced via `validate` since `URIOptions` has no `maxLength`.
 */
export const MAX_URL_LENGTH = 2048;

export const FETCH_ADAPTER_TYPES = ['rss', 'kev'] as const;
export type FetchAdapterType = (typeof FETCH_ADAPTER_TYPES)[number];

/**
 * Stable document ids for the fixed, code-authoritative source catalog. Keep in
 * sync with `DEFAULT_SOURCES` in server setup seeding.
 *
 * CISA KEV is not in the MVP catalog: Continuous Threat Hunt has no Tier 1 path for
 * pure vulnerability intel yet, so the feed would ingest reports nothing can hunt. The
 * `kev` adapter stays registered so re-adding the id here (plus its URL and seed row)
 * is the whole change when that hunt path lands.
 */
export const APPROVED_CATALOG_SOURCE_IDS = [
  'vendor_api:elastic-security-labs',
  'rss:cisa-alerts',
  'rss:uk-ncsc',
  'rss:cert-fr-alerts',
  'rss:cert-fr-threats',
  'rss:cert-eu-advisories',
  'rss:cert-eu-threat-intelligence',
] as const;

export const APPROVED_SOURCE_IDS: ReadonlySet<string> = new Set(APPROVED_CATALOG_SOURCE_IDS);

export const REPORT_SOURCE_TYPES = [
  'rss',
  'text_indicator_list',
  'kev',
  'email',
  'manual',
  'telemetry',
] as const;
export type SourceType = (typeof REPORT_SOURCE_TYPES)[number];

export const SEVERITY_LEVELS = ['low', 'medium', 'high', 'critical'] as const;
export type SeverityLevel = (typeof SEVERITY_LEVELS)[number];

/**
 * The `ioc_tier` values a consumer that wants precision should see.
 *
 * `.threat-intel-indicators` deliberately stores the full candidate set,
 * including `uncertain`, because precision is a property of the consumer rather than
 * of the intel: a hunt query wants recall and a blocking rule wants precision, and
 * one write-time threshold cannot serve both. This is the read-side half of that
 * split, and the filtered per-space alias is built from it.
 */
export const PRECISION_IOC_TIERS = ['discriminating', 'contextual'] as const;

export const IOC_TYPES = ['hash', 'ip', 'domain', 'url', 'email', 'cidr', 'wallet'] as const;
export type IocType = (typeof IOC_TYPES)[number];

export const THREAT_CATEGORIES = [
  'ransomware',
  'phishing',
  'malware',
  'data-breach',
  'vulnerability',
  'nation-state',
  'supply-chain',
  'insider-threat',
  'financial',
  'regulatory',
  'cloud-security',
  'iot-ot',
  'zero-day',
  'apt',
  'general',
  'cloud',
  'cybercrime',
  'iot',
  'ot-ics',
  'government-policy',
  'privacy-compliance',
  'research-tools',
] as const;
export type ThreatCategory = (typeof THREAT_CATEGORIES)[number];

/**
 * What a technology named in a report is, for deciding whether an environment could hold data
 * for it. Only `network_appliance` and `ot_ics_device` are devices Hunt can treat as having no
 * data without their own dataset; every other kind may run on a host the endpoint monitors.
 */
export const TECHNOLOGY_KINDS = [
  'os',
  'host_software',
  'network_appliance',
  'ot_ics_device',
  'cloud_service',
  'saas',
  'library',
] as const;
export type TechnologyKind = (typeof TECHNOLOGY_KINDS)[number];

/**
 * The kinds that can lead to skipping a hunt: a device with no endpoint agent. Every other kind may
 * sit on a monitored host. A reader may skip only on a non-empty list where every entry is one of
 * these: an empty list means assessed and none named, and `[].every(...)` is true. The kind is the
 * model's judgment, so treat it as a strong hint, not a fact. An entry with `demoted_from` was a
 * device label the report did not support, and enrich already rewrote its `kind`.
 *
 * Known limit: one correct `host_software` entry makes "every entry is a device" false, so a
 * report that names a device plus the software that programs it does not skip. That keeps a
 * mislabel from hiding a real threat, and costs recall.
 */
export const DEVICE_TECHNOLOGY_KINDS = [
  'network_appliance',
  'ot_ics_device',
] as const satisfies readonly TechnologyKind[];

/**
 * Whether a report describes something an attacker did (`observed`) or only what a flaw could allow
 * (`potential`). It is the model's judgment of the whole report: `extracted.behaviors` holds both
 * kinds, because an advisory's exploit scenario is stored as a behavior too.
 */
export const ADVERSARY_ACTIVITY = ['observed', 'potential'] as const;
export type AdversaryActivity = (typeof ADVERSARY_ACTIVITY)[number];

export const THREAT_REGIONS = [
  'north-america',
  'south-america',
  'europe',
  'middle-east',
  'africa',
  'south-asia',
  'east-asia',
  'southeast-asia',
  'oceania',
  'global',
] as const;
export type ThreatRegion = (typeof THREAT_REGIONS)[number];
