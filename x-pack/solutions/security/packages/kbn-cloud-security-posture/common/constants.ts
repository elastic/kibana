/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { EntityStoreEuidApi } from '@kbn/entity-store/common/euid_helpers';
import type { VulnSeverity } from './types/vulnerabilities';
import type { MisconfigurationEvaluationStatus } from './types/misconfigurations';

export const KSPM_POLICY_TEMPLATE = 'kspm';
export const CSPM_POLICY_TEMPLATE = 'cspm';
export const CDR_LATEST_NATIVE_MISCONFIGURATIONS_INDEX_ALIAS =
  'security_solution-cloud_security_posture.misconfiguration_latest';

export const DEPRECATED_CDR_LATEST_NATIVE_MISCONFIGURATIONS_INDEX_PATTERN =
  'logs-cloud_security_posture.findings_latest-default';

export const CDR_LATEST_THIRD_PARTY_MISCONFIGURATIONS_INDEX_PATTERN =
  'security_solution-*.misconfiguration_latest';
export const CDR_MISCONFIGURATIONS_INDEX_PATTERN =
  CDR_LATEST_THIRD_PARTY_MISCONFIGURATIONS_INDEX_PATTERN;

export const CDR_MISCONFIGURATIONS_DATA_VIEW_NAME = 'Latest Cloud Security Misconfigurations';
export const LATEST_FINDINGS_RETENTION_POLICY = '26h';
export const MAX_FINDINGS_TO_LOAD = 500;
export const CSP_GET_BENCHMARK_RULES_STATE_ROUTE_PATH =
  '/internal/cloud_security_posture/rules/_get_states';
export const CSP_GET_BENCHMARK_RULES_STATE_API_CURRENT_VERSION = '1';
export const STATUS_ROUTE_PATH = '/internal/cloud_security_posture/status';
export const STATUS_API_CURRENT_VERSION = '1';

/** The base path for all cloud security posture pages. */
export const CLOUD_SECURITY_POSTURE_BASE_PATH = '/cloud_security_posture';

// Array of legacy data view IDs for migration purposes
export const CDR_MISCONFIGURATIONS_DATA_VIEW_ID_PREFIX_LEGACY_VERSIONS = [
  'cloud_security_posture-303eea10-c475-11ec-af18-c5b9b437dbbe', // legacy version 8.x version (logs-cloud_security_posture.findings_latest-*)
  'cloud_security_posture-9129a080-7f48-11ec-8249-431333f83c5f', // legacy version 8.x version (logs-cloud_security_posture.findings-*)
];
// Array of old data view IDs for migration purposes
// Add new deprecated versions here when updating to a new version
export const CDR_MISCONFIGURATIONS_DATA_VIEW_ID_PREFIX_OLD_VERSIONS = [
  'security_solution_cdr_latest_misconfigurations', // v1
];

// Current data view ID - increment version when making breaking changes
export const CDR_MISCONFIGURATIONS_DATA_VIEW_ID_PREFIX =
  'security_solution_cdr_latest_misconfigurations_v2';

export const SECURITY_DEFAULT_DATA_VIEW_ID = 'security-solution-default';

export const CDR_LATEST_NATIVE_VULNERABILITIES_INDEX_PATTERN =
  'logs-cloud_security_posture.vulnerabilities_latest-default';
export const CDR_LATEST_THIRD_PARTY_VULNERABILITIES_INDEX_PATTERN =
  'security_solution-*.vulnerability_latest';
export const CDR_VULNERABILITIES_INDEX_PATTERN = `${CDR_LATEST_THIRD_PARTY_VULNERABILITIES_INDEX_PATTERN},${CDR_LATEST_NATIVE_VULNERABILITIES_INDEX_PATTERN}`;
export const LATEST_VULNERABILITIES_RETENTION_POLICY = '3d';

export const CDR_VULNERABILITIES_DATA_VIEW_NAME = 'Latest Cloud Security Vulnerabilities';

// Array of legacy vulnerabilities data view IDs for migration purposes
export const CDR_VULNERABILITIES_DATA_VIEW_ID_PREFIX_LEGACY_VERSIONS = [
  'cloud_security_posture-c406d945-a359-4c04-9a6a-65d66de8706b', // legacy 8.x version (logs-cloud_security_posture.vulnerabilities-*)
  'cloud_security_posture-07a5e6d6-982d-4c7c-a845-5f2be43279c9', // legacy 8.x version (logs-cloud_security_posture.vulnerabilities_latest-*)
];
// Array of old vulnerabilities data view IDs for migration purposes
// Add new deprecated versions here when updating to a new version
export const CDR_VULNERABILITIES_DATA_VIEW_ID_PREFIX_OLD_VERSIONS = [
  'security_solution_cdr_latest_vulnerabilities', // v1
];

// Current vulnerabilities data view ID - increment version when making breaking changes
export const CDR_VULNERABILITIES_DATA_VIEW_ID_PREFIX =
  'security_solution_cdr_latest_vulnerabilities_v2';

// meant as a temp workaround to get good enough posture view for 3rd party integrations, see https://github.com/elastic/security-team/issues/10683 and https://github.com/elastic/security-team/issues/10801
export const CDR_EXTENDED_VULN_RETENTION_POLICY = '90d';

export const CSP_MISCONFIGURATIONS_DATASET = 'cloud_security_posture.findings';

export const VULNERABILITIES_SEVERITY: Record<VulnSeverity, VulnSeverity> = {
  LOW: 'LOW',
  MEDIUM: 'MEDIUM',
  HIGH: 'HIGH',
  CRITICAL: 'CRITICAL',
  UNKNOWN: 'UNKNOWN',
};

export const MISCONFIGURATION_STATUS: Record<string, MisconfigurationEvaluationStatus> = {
  PASSED: 'passed',
  FAILED: 'failed',
  UNKNOWN: 'unknown',
};

export const CSP_MOMENT_FORMAT = 'MMMM D, YYYY @ HH:mm:ss.SSS';

// A mapping of in-development features to their status. These features should be hidden from users but can be easily
// activated via a simple code change in a single location.
export const INTERNAL_FEATURE_FLAGS = {
  showManageRulesMock: false,
  showFindingFlyoutEvidence: true,
} as const;

export const DETECTION_RULE_RULES_API_CURRENT_VERSION = '2023-10-31';

export const FINDINGS_INDEX_PATTERN = 'logs-cloud_security_posture.findings-default*';

export const CLOUD_SECURITY_PLUGIN_VERSION = '1.9.0';

/**
 * Relationship fields available in the generic entities index.
 * These represent static/configuration-based relationships between entities.
 *
 * NOTE: ES|QL FORK supports a maximum of 8 branches. The relationship fetching logic in
 * fetch_entity_relationships_graph.ts batches this list into groups of at most 8 fields, each
 * issued as its own ES|QL query, so this list may grow past 8 entries without further changes.
 */
export const ENTITY_RELATIONSHIP_FIELDS = [
  'accesses_frequently',
  'accesses_infrequently',
  'administers',
  'communicates_with',
  'depends_on',
  'owns',
  'owns_inferred',
  'resolution.resolved_to',
  'supervises',
] as const;

export const ENTITY_RELATIONSHIP_LABELS: Record<
  (typeof ENTITY_RELATIONSHIP_FIELDS)[number],
  string
> = {
  accesses_frequently: 'Accesses frequently',
  accesses_infrequently: 'Accesses infrequently',
  administers: 'Administers',
  communicates_with: 'Communicates with',
  depends_on: 'Depends on',
  owns: 'Owns',
  owns_inferred: 'Owns (inferred)',
  'resolution.resolved_to': 'Resolved to',
  supervises: 'Supervises',
};

/**
 * ECS entity actor fields used for graph visualization (entity store v1 / pre-populated IDs).
 * NOTE: The order has meaning - it represents the fallback mechanism for detecting the actor field.
 */
export const GRAPH_ACTOR_ENTITY_FIELDS = [
  'user.entity.id',
  'host.entity.id',
  'service.entity.id',
  'entity.id',
] as const;

/**
 * ECS entity target fields used for graph visualization (entity store v1 / pre-populated IDs).
 * NOTE: The order does NOT have meaning - all target fields are captured and aggregated together.
 */
export const GRAPH_TARGET_ENTITY_FIELDS = [
  'user.target.entity.id',
  'host.target.entity.id',
  'service.target.entity.id',
  'entity.target.id',
] as const;
/**
 * Fields read by the `entity.namespace` field evaluation rather than by EUID composition.
 * They are namespace-agnostic (never rewritten to a `.target.` form) and are carried in the
 * `all` bucket so `euid.kql.getEuidFilterBasedOnDocument` can reproduce the entity's namespace
 * clause: without them a filter for `user:alice@example.com@gcp` also matches the `@okta` and
 * `@entra_id` entities with the same email, which are distinct entities.
 *
 * `event.module` / `data_stream.dataset` drive the `sourceMatchesAny` lists; `event.kind` and
 * `cloud.provider` drive the condition-based branches (local namespace, asset-discovery
 * provider mapping) — see `entity_store/common/domain/definitions/user.ts`.
 */
export const ENTITY_NAMESPACE_SOURCE_FIELDS = [
  'event.dataset',
  'event.module',
  'data_stream.dataset',
  'event.kind',
  'cloud.provider',
];

/**
 * Raw source fields used to compute actor EUIDs in entity store v2.
 * These mirror the identity fields from Entity Store definitions.
 * Server-side code derives these dynamically via euid.getEuidSourceFields().
 */
export const getGraphActorEuidSourceFields = ({
  euid,
  getBuiltInEntityDefinition,
}: EntityStoreEuidApi) => {
  return {
    user: [...euid.getEuidSourceFields(getBuiltInEntityDefinition('user')).identitySourceFields],
    host: [...euid.getEuidSourceFields(getBuiltInEntityDefinition('host')).identitySourceFields],
    service: [
      ...euid.getEuidSourceFields(getBuiltInEntityDefinition('service')).identitySourceFields,
    ],
    generic: [
      ...euid.getEuidSourceFields(getBuiltInEntityDefinition('generic')).identitySourceFields,
    ],
    all: [...ENTITY_NAMESPACE_SOURCE_FIELDS],
  };
};

const TYPED_ENTITY_PREFIXES = ['user', 'host', 'service'] as const;

/** Reads a dotted field from a flat (`'user.name'`) or nested (`{ user: { name } }`) record. */
const readRecordField = (record: object, field: string): unknown => {
  if (field in record) return (record as Record<string, unknown>)[field];
  return field
    .split('.')
    .reduce<unknown>(
      (value, key) =>
        value != null && typeof value === 'object'
          ? (value as Record<string, unknown>)[key]
          : undefined,
      record
    );
};

/**
 * Projects an Entity Store record onto the source fields the graph uses to identify an entity: the
 * identity fields of its type plus the namespace fields. This is the `sourceFields` a graph node
 * carries, so filters built from it match the ones the node's actions build.
 *
 * Accepts a flat or nested record, and its own output.
 */
export const getEntitySourceFieldsFromRecord = ({
  entityId,
  record,
  euidApi,
}: {
  entityId: string;
  record: object;
  euidApi: EntityStoreEuidApi;
}): Record<string, string | string[]> => {
  const buckets = getGraphActorEuidSourceFields(euidApi);
  const entityType = TYPED_ENTITY_PREFIXES.find((prefix) => entityId.startsWith(`${prefix}:`));
  const fields = [...buckets.all, ...buckets[entityType ?? 'generic']];

  return fields.reduce<Record<string, string | string[]>>((result, field) => {
    const value = readRecordField(record, field);
    if (value == null) return result;
    return { ...result, [field]: Array.isArray(value) ? value.map(String) : String(value) };
  }, {});
};

function toTargetField(field: string): string {
  return field.replace('.', '.target.');
}

/**
 * Raw source fields used to compute target EUIDs in entity store v2.
 * Target-namespace equivalents of GRAPH_ACTOR_EUID_SOURCE_FIELDS.
 */
export const getGraphTargetEuidSourceFields = ({
  euid,
  getBuiltInEntityDefinition,
}: EntityStoreEuidApi) => {
  return {
    user: [
      ...euid
        .getEuidSourceFields(getBuiltInEntityDefinition('user'))
        .identitySourceFields.map(toTargetField),
    ],
    host: [
      ...euid
        .getEuidSourceFields(getBuiltInEntityDefinition('host'))
        .identitySourceFields.map(toTargetField),
    ],
    service: [
      ...euid
        .getEuidSourceFields(getBuiltInEntityDefinition('service'))
        .identitySourceFields.map(toTargetField),
    ],
    generic: [
      ...euid
        .getEuidSourceFields(getBuiltInEntityDefinition('generic'))
        .identitySourceFields.map(toTargetField),
    ],
    // Namespace sources describe the event, not the actor/target side, so they are not
    // rewritten to the `.target.` namespace.
    all: [...ENTITY_NAMESPACE_SOURCE_FIELDS],
  };
};

export type EuidSourceFields = ReturnType<typeof getGraphActorEuidSourceFields>;

export const GRAPH_SUPPORTED_RUNTIME_MAPPINGS_INTEGRATIONS = [
  'aws_bedrock',
  'aws_bedrock_agentcore',
  'aws_cloudtrail_otel',
  'aws_securityhub',
  'aws_vpcflow_otel',
  'azure_ai_foundry',
  'azure_app_service',
  'azure_openai',
  'checkpoint_email',
  'cisco_meraki',
  'cisco_secure_email_gateway',
  'cisco_umbrella',
  'citrix_waf',
  'corelight',
  'cyera',
  'darktrace',
  'entityanalytics_ad',
  'entityanalytics_okta',
  'extrahop',
  'forgerock',
  'fortinet_fortigate',
  'gcp_vertexai',
  'gitlab',
  'greenhouse',
  'infoblox_bloxone_ddi',
  'jamf_pro',
  'linux',
  'm365_defender',
  'microsoft_dhcp',
  'microsoft_intune',
  'openai',
  'osquery',
  'ping_federate',
  'ping_one',
  'prisma_cloud',
  'qualys_vmdr',
  'salesforce',
  'servicenow',
  'slack',
  'snort',
  'snyk',
  'suricata',
  'sysdig',
  'tanium',
  'ti_misp',
  'wiz',
  'zscaler_zia',
] as const;

export const isGraphSupportedRuntimeMappingsIntegration = (dataset: string): boolean =>
  GRAPH_SUPPORTED_RUNTIME_MAPPINGS_INTEGRATIONS.some(
    (integration) => dataset === integration || dataset.startsWith(`${integration}.`)
  );
