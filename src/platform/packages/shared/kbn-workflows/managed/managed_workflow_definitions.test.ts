/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import { z } from '@kbn/zod/v4';
import { getManagedWorkflowDefinitions, managedWorkflowDefinitions } from '.';
import type { ManagedWorkflowTemplateValuesById } from '.';
import {
  ALERTZERO_ACTION_WORKFLOW_IDS,
  ALERTZERO_ALERT_TRIAGE_WORKFLOW_IDS,
  ALERTZERO_ATTACK_DISCOVERY_WORKFLOW_IDS,
  ALERTZERO_CREATE_PROPOSAL_WORKFLOW_ID,
  ALERTZERO_FORENSICS_WORKFLOW_IDS,
  ALERTZERO_MANAGED_WORKER_WORKFLOW_IDS,
  ALERTZERO_RULE_WORKFLOW_IDS,
  ALERTZERO_WORKER_DETECTION_RULE_COVERAGE_WORKFLOW_ID,
  ALERTZERO_WORKER_DETECTION_RULE_TUNING_WORKFLOW_ID,
  ALERTZERO_WORKER_FLOOR_ALERT_TRIAGE_WORKFLOW_ID,
  ALERTZERO_WORKER_FLOOR_ATTACK_DISCOVERY_WORKFLOW_ID,
  ALERTZERO_WORKER_FORENSICS_ENDPOINT_ANALYSIS_WORKFLOW_ID,
  ALERTZERO_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_WORKFLOW_ID,
  CONTEXT_ENGINE_DREAMING_BATCH_WORKFLOW_ID,
  CONTEXT_ENGINE_DREAMING_WORKFLOW_ID,
  CONTEXT_ENGINE_FEEDBACK_ANALYSIS_WORKFLOW_ID,
  CONTEXT_ENGINE_MAINTENANCE_WORKFLOW_ID,
  CONTEXT_ENGINE_RELATIONSHIPS_BATCH_WORKFLOW_ID,
  CONTEXT_ENGINE_RELATIONSHIPS_WORKFLOW_ID,
  CONTEXT_ENGINE_TRANSCRIPT_DREAMING_BATCH_WORKFLOW_ID,
  CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID,
  DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ACCESSES_AWS_CLOUDTRAIL_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ACCESSES_CROWDSTRIKE_FDR_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ACCESSES_ELASTIC_DEFEND_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ACCESSES_SYSTEM_AUTH_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ACCESSES_SYSTEM_SECURITY_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ADMINISTERS_ACTIVE_DIRECTORY_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_AWS_CLOUDTRAIL_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_CROWDSTRIKE_FDR_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_ELASTIC_DEFEND_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_JAMF_PRO_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_SYSTEM_AUTH_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_SYSTEM_SECURITY_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_OWNS_ENTRA_ID_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_OWNS_OKTA_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_ENTRA_ID_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_GOOGLE_WORKSPACE_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_OKTA_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_SAILPOINT_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_WORKDAY_WORKFLOW_ID,
  EXAMPLE_MANAGED_WORKFLOW_ID,
  EXAMPLE_SERVICE_ACCOUNT_WORKFLOW_ID,
  NIGHTSHIFT_BOUND_AGENT_OPTIMIZE_WORKFLOW_ID,
  NIGHTSHIFT_BOUND_DECISION_TREE_HYDRATE_WORKFLOW_ID,
  NIGHTSHIFT_BOUND_INVESTIGATION_FAILURE_SWEEP_WORKFLOW_ID,
  NIGHTSHIFT_BOUND_INVESTIGATION_WORKFLOW_ID,
  NIGHTSHIFT_BOUND_SANDBOX_MATERIALIZE_WORKSPACE_WORKFLOW_ID,
  NIGHTSHIFT_BOUND_SLACK_THREAD_WORKFLOW_ID,
  NIGHTSHIFT_CONTINUOUS_DETECTION_WORKFLOW_ID,
  NIGHTSHIFT_DETECTION_RECONCILE_WORKFLOW_ID,
  SECURITY_ALERT_ANALYSIS_WORKFLOW_ID,
  SIGNIFICANT_EVENTS_SCHEDULED_DETECTION_WORKFLOW_ID,
  SIGNIFICANT_EVENTS_SCHEDULED_REVIEW_WORKFLOW_ID,
} from './definitions';
import CONTEXT_ENGINE_DREAMING_YAML from './definitions/context_engine/dreaming.yaml';
import CONTEXT_ENGINE_DREAMING_BATCH_YAML from './definitions/context_engine/dreaming_batch.yaml';
import CONTEXT_ENGINE_TRANSCRIPT_DREAMING_YAML from './definitions/context_engine/dreaming_transcripts.yaml';
import CONTEXT_ENGINE_TRANSCRIPT_DREAMING_BATCH_YAML from './definitions/context_engine/dreaming_transcripts_batch.yaml';
import CONTEXT_ENGINE_MAINTENANCE_YAML from './definitions/context_engine/maintenance.yaml';
import CONTEXT_ENGINE_RELATIONSHIPS_YAML from './definitions/context_engine/relationships.yaml';
import CONTEXT_ENGINE_RELATIONSHIPS_BATCH_YAML from './definitions/context_engine/relationships_batch.yaml';
import type { ManagedWorkflowDefinition, ManagedWorkflowTemplateValues } from './types';
import { isIssueOnTemplateValue } from '../common/utils';
import { visitNestedSteps } from '../definition/definition_utils';
import type { VisitNestedStepEntry, WorkflowStep } from '../definition/definition_utils';
import { getElasticsearchConnectors } from '../spec/elasticsearch';
import { getKibanaConnectors } from '../spec/kibana';
import { resolveKibanaStepTypeAlias } from '../spec/kibana/aliases';
import {
  ElasticsearchRequestStepInputSchema,
  KibanaRequestStepInputSchema,
  WorkflowSchemaBase,
} from '../spec/schema';

const ManagedWorkflowSchema = WorkflowSchemaBase.extend({
  triggers: z.array(z.object({ type: z.string().min(1) }).passthrough()).min(1),
});

type RegistryManagedWorkflowDefinition = (typeof managedWorkflowDefinitions)[number];
type TemplateManagedWorkflowDefinition<TDefinition> = TDefinition extends {
  yamlTemplate: (values: infer _TValues) => string;
}
  ? TDefinition
  : never;
type RegistryTemplateManagedWorkflowDefinition =
  TemplateManagedWorkflowDefinition<RegistryManagedWorkflowDefinition>;
type YamlTemplateManagedWorkflowDefinition = ManagedWorkflowDefinition & {
  yamlTemplate: (values: ManagedWorkflowTemplateValues) => string;
};

type DigitalExperienceReportValues =
  ManagedWorkflowTemplateValuesById[typeof DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID];

// The report without a delivery channel: each variant below adds the channel it checks.
const digitalExperienceReportBase: DigitalExperienceReportValues = {
  name: 'Weekly scorecard: checkout-web',
  serviceName: 'checkout-web',
  environment: 'production',
  lookbackDays: 7,
  frequency: 'WEEKLY',
  weekday: 'MO',
  hour: 9,
  minute: 0,
  timeZone: 'UTC',
  onlyOnRegression: true,
};

const templateRepresentativeValuesById: ManagedWorkflowTemplateValuesById = {
  [EXAMPLE_SERVICE_ACCOUNT_WORKFLOW_ID]: { serviceAccountId: 'example-account' },
  [NIGHTSHIFT_BOUND_INVESTIGATION_WORKFLOW_ID]: { serviceAccountId: 'kibana/nightshift_agent' },
  [NIGHTSHIFT_BOUND_SANDBOX_MATERIALIZE_WORKSPACE_WORKFLOW_ID]: {
    serviceAccountId: 'kibana/nightshift_agent',
  },
  [NIGHTSHIFT_BOUND_AGENT_OPTIMIZE_WORKFLOW_ID]: { serviceAccountId: 'kibana/nightshift_agent' },
  [NIGHTSHIFT_BOUND_DECISION_TREE_HYDRATE_WORKFLOW_ID]: {
    serviceAccountId: 'kibana/nightshift_agent',
  },
  [NIGHTSHIFT_BOUND_SLACK_THREAD_WORKFLOW_ID]: { serviceAccountId: 'kibana/nightshift_agent' },
  [NIGHTSHIFT_BOUND_INVESTIGATION_FAILURE_SWEEP_WORKFLOW_ID]: {
    serviceAccountId: 'kibana/nightshift_agent',
  },
  [NIGHTSHIFT_CONTINUOUS_DETECTION_WORKFLOW_ID]: {
    serviceAccountId: 'kibana/nightshift_detection',
  },
  [NIGHTSHIFT_DETECTION_RECONCILE_WORKFLOW_ID]: {
    serviceAccountId: 'kibana/nightshift_detection',
  },
  [ENTITY_RELATIONSHIPS_ACCESSES_AWS_CLOUDTRAIL_WORKFLOW_ID]: {
    serviceAccountId: 'kibana/entity_store_maintainers',
  },
  [ENTITY_RELATIONSHIPS_ACCESSES_CROWDSTRIKE_FDR_WORKFLOW_ID]: {
    serviceAccountId: 'kibana/entity_store_maintainers',
  },
  [ENTITY_RELATIONSHIPS_ACCESSES_ELASTIC_DEFEND_WORKFLOW_ID]: {
    serviceAccountId: 'kibana/entity_store_maintainers',
  },
  [ENTITY_RELATIONSHIPS_ACCESSES_SYSTEM_AUTH_WORKFLOW_ID]: {
    serviceAccountId: 'kibana/entity_store_maintainers',
  },
  [ENTITY_RELATIONSHIPS_ACCESSES_SYSTEM_SECURITY_WORKFLOW_ID]: {
    serviceAccountId: 'kibana/entity_store_maintainers',
  },
  [ENTITY_RELATIONSHIPS_ADMINISTERS_ACTIVE_DIRECTORY_WORKFLOW_ID]: {
    serviceAccountId: 'kibana/entity_store_maintainers',
  },
  [ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_AWS_CLOUDTRAIL_WORKFLOW_ID]: {
    serviceAccountId: 'kibana/entity_store_maintainers',
  },
  [ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_CROWDSTRIKE_FDR_WORKFLOW_ID]: {
    serviceAccountId: 'kibana/entity_store_maintainers',
  },
  [ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_ELASTIC_DEFEND_WORKFLOW_ID]: {
    serviceAccountId: 'kibana/entity_store_maintainers',
  },
  [ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_JAMF_PRO_WORKFLOW_ID]: {
    serviceAccountId: 'kibana/entity_store_maintainers',
  },
  [ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_SYSTEM_AUTH_WORKFLOW_ID]: {
    serviceAccountId: 'kibana/entity_store_maintainers',
  },
  [ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_SYSTEM_SECURITY_WORKFLOW_ID]: {
    serviceAccountId: 'kibana/entity_store_maintainers',
  },
  [ENTITY_RELATIONSHIPS_OWNS_ENTRA_ID_WORKFLOW_ID]: {
    serviceAccountId: 'kibana/entity_store_maintainers',
  },
  [ENTITY_RELATIONSHIPS_OWNS_OKTA_WORKFLOW_ID]: {
    serviceAccountId: 'kibana/entity_store_maintainers',
  },
  [ENTITY_RELATIONSHIPS_SUPERVISES_ENTRA_ID_WORKFLOW_ID]: {
    serviceAccountId: 'kibana/entity_store_maintainers',
  },
  [ENTITY_RELATIONSHIPS_SUPERVISES_GOOGLE_WORKSPACE_WORKFLOW_ID]: {
    serviceAccountId: 'kibana/entity_store_maintainers',
  },
  [ENTITY_RELATIONSHIPS_SUPERVISES_OKTA_WORKFLOW_ID]: {
    serviceAccountId: 'kibana/entity_store_maintainers',
  },
  [ENTITY_RELATIONSHIPS_SUPERVISES_SAILPOINT_WORKFLOW_ID]: {
    serviceAccountId: 'kibana/entity_store_maintainers',
  },
  [ENTITY_RELATIONSHIPS_SUPERVISES_WORKDAY_WORKFLOW_ID]: {
    serviceAccountId: 'kibana/entity_store_maintainers',
  },
  [EXAMPLE_MANAGED_WORKFLOW_ID]: {
    recipient: 'World',
  },
  [CONTEXT_ENGINE_FEEDBACK_ANALYSIS_WORKFLOW_ID]: {
    aiIndexId: 'my-ai-index',
    intervalMinutes: 1440,
  },
  [CONTEXT_ENGINE_DREAMING_WORKFLOW_ID]: {
    aiIndexId: 'my-ai-index',
    instanceKey: 'my-ai-index-0123456789abcdef',
    memoriesIndex: 'ai-index-idx-my-ai-index',
    intervalMinutes: 60,
    connectorId: '',
    instructions: 'Remember what customers "prefer".\nIgnore {{ small talk }}.',
    factTypes: [{ type: 'preference', description: 'Something a customer wants: a seat.' }],
    entityTypes: [{ type: 'customer', attributes: ['tier'] }, { type: 'city' }],
    relationshipTypes: [{ type: 'lives_in', description: 'A customer lives in a city.' }],
  },
  [CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID]: {
    aiIndexId: 'my-ai-index',
    instanceKey: 'my-ai-index-0123456789abcdef',
    memoriesIndex: 'ai-index-idx-my-ai-index',
    intervalMinutes: 60,
    connectorId: 'my-connector',
    instructions: 'Remember what customers "prefer".\nIgnore {{ small talk }}.',
    factTypes: [{ type: 'preference', description: 'Something a customer wants: a seat.' }],
    entityTypes: [{ type: 'customer', attributes: ['tier'] }, { type: 'city' }],
    relationshipTypes: [{ type: 'lives_in', description: 'A customer lives in a city.' }],
  },
  [CONTEXT_ENGINE_RELATIONSHIPS_WORKFLOW_ID]: {
    aiIndexId: 'my-ai-index',
    instanceKey: 'my-ai-index-0123456789abcdef',
    memoriesIndex: 'ai-index-idx-my-ai-index',
    intervalMinutes: 60,
    connectorId: 'my-connector',
    instructions: 'Remember what customers "prefer".\nIgnore {{ small talk }}.',
    factTypes: [{ type: 'preference', description: 'Something a customer wants: a seat.' }],
    entityTypes: [{ type: 'customer', attributes: ['tier'] }, { type: 'city' }],
    relationshipTypes: [{ type: 'lives_in', description: 'A customer lives in a city.' }],
  },
  [CONTEXT_ENGINE_DREAMING_BATCH_WORKFLOW_ID]: {
    aiIndexId: 'my-ai-index',
    instanceKey: 'my-ai-index-0123456789abcdef',
    memoriesIndex: 'ai-index-idx-my-ai-index',
    intervalMinutes: 60,
    connectorId: 'my-connector',
    instructions: 'Remember what customers "prefer".\nIgnore {{ small talk }}.',
    factTypes: [{ type: 'preference', description: 'Something a customer wants: a seat.' }],
    entityTypes: [{ type: 'customer', attributes: ['tier'] }, { type: 'city' }],
    relationshipTypes: [{ type: 'lives_in', description: 'A customer lives in a city.' }],
  },
  [CONTEXT_ENGINE_RELATIONSHIPS_BATCH_WORKFLOW_ID]: {
    aiIndexId: 'my-ai-index',
    instanceKey: 'my-ai-index-0123456789abcdef',
    memoriesIndex: 'ai-index-idx-my-ai-index',
    intervalMinutes: 60,
    connectorId: 'my-connector',
    instructions: 'Remember what customers "prefer".\nIgnore {{ small talk }}.',
    factTypes: [{ type: 'preference', description: 'Something a customer wants: a seat.' }],
    entityTypes: [{ type: 'customer', attributes: ['tier'] }, { type: 'city' }],
    relationshipTypes: [{ type: 'lives_in', description: 'A customer lives in a city.' }],
  },
  [CONTEXT_ENGINE_MAINTENANCE_WORKFLOW_ID]: {
    aiIndexId: 'my-ai-index',
    instanceKey: 'my-ai-index-0123456789abcdef',
    connectorId: 'my-connector',
    instructions: 'Remember what customers "prefer".\nIgnore {{ small talk }}.',
    maintenanceIntervalMinutes: 1440,
    maintenanceMode: 'report',
  },
  [CONTEXT_ENGINE_TRANSCRIPT_DREAMING_BATCH_WORKFLOW_ID]: {
    aiIndexId: 'my-ai-index',
    instanceKey: 'my-ai-index-0123456789abcdef',
    memoriesIndex: 'ai-index-idx-my-ai-index',
    intervalMinutes: 60,
    connectorId: 'my-connector',
    instructions: 'Remember what customers "prefer".\nIgnore {{ small talk }}.',
    factTypes: [{ type: 'preference', description: 'Something a customer wants: a seat.' }],
    entityTypes: [{ type: 'customer', attributes: ['tier'] }, { type: 'city' }],
    relationshipTypes: [{ type: 'lives_in', description: 'A customer lives in a city.' }],
  },
  [ALERTZERO_WORKER_FLOOR_ALERT_TRIAGE_WORKFLOW_ID]: {
    settingsVersion: 2,
    autonomyLevel: 'manual',
    scheduleInterval: '15m',
    extras: {
      autoCloseConfidenceScoreMinThreshold: 0.85,
      budgetPerHour: 1300,
      lookbackHours: 24,
      minSeverity: 'low',
      excludeBuildingBlocks: false,
      excludedRuleTags: [],
    },
  },
  [ALERTZERO_WORKER_FLOOR_ATTACK_DISCOVERY_WORKFLOW_ID]: {
    settingsVersion: 1,
    autonomyLevel: 'manual',
    scheduleInterval: '24h',
  },
  [ALERTZERO_WORKER_FORENSICS_ENDPOINT_ANALYSIS_WORKFLOW_ID]: {
    settingsVersion: 1,
    autonomyLevel: 'manual',
  },
  [ALERTZERO_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_WORKFLOW_ID]: {
    settingsVersion: 1,
    autonomyLevel: 'manual',
    scheduleInterval: '4h',
  },
  [ALERTZERO_WORKER_DETECTION_RULE_TUNING_WORKFLOW_ID]: {
    settingsVersion: 1,
    autonomyLevel: 'manual',
    scheduleInterval: '2h',
    extras: { analysisWindowDays: 7, fpCountThreshold: 10, fpRateThresholdPct: 50 },
  },
  [ALERTZERO_WORKER_DETECTION_RULE_COVERAGE_WORKFLOW_ID]: {
    settingsVersion: 1,
    autonomyLevel: 'manual',
    scheduleInterval: '1h',
    extras: { lookbackDays: 14, maxGapsPerRun: 5 },
  },
  [SIGNIFICANT_EVENTS_SCHEDULED_DETECTION_WORKFLOW_ID]: {
    detectionIntervalMinutes: 30,
    detectionBucketIntervalMinutes: 1,
    detectionLookbackMinutes: 40,
    targetCoverageMinutes: 30,
  },
  [SIGNIFICANT_EVENTS_SCHEDULED_REVIEW_WORKFLOW_ID]: {
    reviewIntervalMinutes: 10,
    discoveryBatchSize: 3,
    maxReviewPasses: 3,
    flakyRuleDetectionThreshold: 10,
    flakyRuleProbeAfterMinutes: 360,
    flakyRuleExemptSeverityScore: 80,
  },
  [DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID]: {
    ...digitalExperienceReportBase,
    connectorId: 'email-connector-1',
    recipients: ['team@example.com'],
    slack: { connectorId: 'slack-connector-1', connectorTypeId: '.slack2', channel: 'C0123456789' },
    teams: { connectorId: 'teams-connector-1' },
  },
};

const digitalExperienceReportVariants: Record<string, DigitalExperienceReportValues> = {
  'email only': {
    ...digitalExperienceReportBase,
    connectorId: 'email-connector-1',
    recipients: ['team@example.com'],
  },
  'Slack (v2) that uploads the PDF': {
    ...digitalExperienceReportBase,
    slack: { connectorId: 'slack-v2-1', connectorTypeId: '.slack2', channel: 'C0123456789' },
  },
  'Slack (v2) through the Elastic Slack app': {
    ...digitalExperienceReportBase,
    slack: {
      connectorId: 'slack-v2-app-1',
      connectorTypeId: '.slack2',
      channel: '#web-performance',
      attachesPdf: false,
    },
  },
  'Slack API with a channel ID': {
    ...digitalExperienceReportBase,
    slack: { connectorId: 'slack-api-1', connectorTypeId: '.slack_api', channel: 'C0123456789' },
  },
  'Slack API with a channel name': {
    ...digitalExperienceReportBase,
    slack: {
      connectorId: 'slack-api-1',
      connectorTypeId: '.slack_api',
      channel: '#web-performance',
    },
  },
  'Slack webhook': {
    ...digitalExperienceReportBase,
    slack: { connectorId: 'slack-webhook-1', connectorTypeId: '.slack' },
  },
  'Microsoft Teams': {
    ...digitalExperienceReportBase,
    teams: { connectorId: 'teams-connector-1' },
  },
};

// A template renders different YAML for different values. The representative values above are
// rendered by every test below; these variants are rendered by the tests that check the YAML itself,
// so each snippet a template can produce is validated in CI and not only when it is installed.
const templateVariantValuesById: Record<string, Record<string, ManagedWorkflowTemplateValues>> = {
  [DIGITAL_EXPERIENCE_SCORECARD_REPORT_WORKFLOW_ID]: digitalExperienceReportVariants,
};

const templateValuesLookup = templateRepresentativeValuesById as Record<
  string,
  ManagedWorkflowTemplateValues | undefined
>;

const managedDefinitionsById: Array<[string, RegistryManagedWorkflowDefinition]> =
  managedWorkflowDefinitions.map((definition) => [definition.id, definition]);
const managedTemplateDefinitionsById: Array<[string, RegistryTemplateManagedWorkflowDefinition]> =
  managedDefinitionsById.filter(
    (definitionEntry): definitionEntry is [string, RegistryTemplateManagedWorkflowDefinition] =>
      hasYamlTemplate(definitionEntry[1])
  );

const alertZeroWorkflowIds = new Set<string>([
  ...ALERTZERO_MANAGED_WORKER_WORKFLOW_IDS,
  ...ALERTZERO_RULE_WORKFLOW_IDS,
  ...ALERTZERO_ATTACK_DISCOVERY_WORKFLOW_IDS,
  ...ALERTZERO_FORENSICS_WORKFLOW_IDS,
  ...ALERTZERO_ALERT_TRIAGE_WORKFLOW_IDS,
  ...ALERTZERO_ACTION_WORKFLOW_IDS,
]);

const alertZeroDefinitionsById = managedDefinitionsById.filter(([id]) =>
  alertZeroWorkflowIds.has(id)
);

const staticDefinitionsById = managedDefinitionsById.filter(
  ([, definition]) => definition.management.lifecycle === 'static'
);

function hasYamlTemplate(
  definition: ManagedWorkflowDefinition
): definition is YamlTemplateManagedWorkflowDefinition {
  return typeof definition.yamlTemplate === 'function';
}

function hasYaml(
  definition: ManagedWorkflowDefinition
): definition is ManagedWorkflowDefinition & { yaml: string } {
  return typeof definition.yaml === 'string';
}

const connectorsByType = new Map(
  [...getElasticsearchConnectors(), ...getKibanaConnectors()].map((connector) => [
    connector.type,
    connector,
  ])
);

// The generic request steps have no package connector: the editor checks them against these.
const requestStepParamsSchemas = new Map<string, z.ZodType>([
  ['elasticsearch.request', ElasticsearchRequestStepInputSchema],
  ['kibana.request', KibanaRequestStepInputSchema],
]);

const SCHEMA_GAP_HINT =
  'Hint: if Elasticsearch accepts this body, the generated schema is missing a case from the spec. Fix it in the OAS preprocessors (`kbn-workflows/scripts/shared/oas_*.ts`) and run `node scripts/generate_workflow_es_contracts.js`.';

const KIBANA_REQUEST_HINT =
  'Hint: a `kibana.request` step takes `method`, `path`, `headers` and `query` directly under `with`, not nested under `request`.';

const KIBANA_SCHEMA_HINT =
  'Hint: the editor validates `with` against the generated connector schema for this step type. If the API accepts this body, fix the connector contract (`kbn-workflows/spec/kibana`).';

const getFailureHint = (stepType: string): string => {
  if (stepType === 'kibana.request') {
    return KIBANA_REQUEST_HINT;
  }
  return stepType.startsWith('kibana.') ? KIBANA_SCHEMA_HINT : SCHEMA_GAP_HINT;
};

/** Renders a definition with the given values, or with its representative values when none are given. */
function renderWorkflowYaml(
  definition: ManagedWorkflowDefinition,
  values?: ManagedWorkflowTemplateValues
): string {
  const { id } = definition;

  if (hasYaml(definition)) {
    return definition.yaml;
  }

  if (!hasYamlTemplate(definition)) {
    throw new Error(`Managed workflow '${id}' must define either yaml or yamlTemplate`);
  }

  const templateValues = values ?? templateValuesLookup[definition.id];
  if (!templateValues) {
    throw new Error(
      `Missing representative template values for managed workflow '${definition.id}'. Add an entry to templateRepresentativeValuesById.`
    );
  }

  return definition.yamlTemplate(templateValues);
}

type RenderCase = [
  name: string,
  definition: ManagedWorkflowDefinition,
  values: ManagedWorkflowTemplateValues | undefined,
];

// One case per variant of a template, named after the workflow and the variant.
const templateVariantCases: RenderCase[] = managedTemplateDefinitionsById.flatMap(
  ([id, definition]) =>
    Object.entries(templateVariantValuesById[id] ?? {}).map(([variant, values]): RenderCase => [
      `${id} with ${variant}`,
      definition,
      values,
    ])
);

// Every definition with its representative values, then every template variant.
const renderCases: RenderCase[] = [
  ...managedDefinitionsById.map(([id, definition]): RenderCase => [id, definition, undefined]),
  ...templateVariantCases,
];
const templateRenderCases: RenderCase[] = [
  ...managedTemplateDefinitionsById.map(([id, definition]): RenderCase => [
    id,
    definition,
    undefined,
  ]),
  ...templateVariantCases,
];

/** Matches the `__SCREAMING_SNAKE__` placeholders that yamlTemplate definitions substitute. */
const UNREPLACED_TOKEN_PATTERN = /__[A-Z][A-Z0-9_]*__/g;

function createContentFingerprint(content: string): string {
  let fingerprint = 0;
  for (const character of content) {
    fingerprint = (fingerprint * 31 + character.charCodeAt(0)) % 0xffffffff;
  }
  return fingerprint.toString(16).padStart(8, '0');
}

it.each([
  [CONTEXT_ENGINE_DREAMING_WORKFLOW_ID, CONTEXT_ENGINE_DREAMING_YAML, '12:06bd4db6'],
  [CONTEXT_ENGINE_DREAMING_BATCH_WORKFLOW_ID, CONTEXT_ENGINE_DREAMING_BATCH_YAML, '4:93ecc19e'],
  [CONTEXT_ENGINE_RELATIONSHIPS_WORKFLOW_ID, CONTEXT_ENGINE_RELATIONSHIPS_YAML, '6:5f3b4ef9'],
  [
    CONTEXT_ENGINE_RELATIONSHIPS_BATCH_WORKFLOW_ID,
    CONTEXT_ENGINE_RELATIONSHIPS_BATCH_YAML,
    '3:a0b77483',
  ],
  [CONTEXT_ENGINE_MAINTENANCE_WORKFLOW_ID, CONTEXT_ENGINE_MAINTENANCE_YAML, '5:64036954'],
  [
    CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID,
    CONTEXT_ENGINE_TRANSCRIPT_DREAMING_YAML,
    '12:b941e1d3',
  ],
  [
    CONTEXT_ENGINE_TRANSCRIPT_DREAMING_BATCH_WORKFLOW_ID,
    CONTEXT_ENGINE_TRANSCRIPT_DREAMING_BATCH_YAML,
    '10:4911e68d',
  ],
] as const)(
  'requires bumping %s definition.version together with the fingerprint of its render inputs',
  (workflowId, inputs, expectedFingerprint) => {
    const definition = managedWorkflowDefinitions.find(({ id }) => id === workflowId);
    if (!definition) throw new Error(`Managed workflow "${workflowId}" is not registered`);
    const actualFingerprint = `${definition.version}:${createContentFingerprint(inputs)}`;
    if (actualFingerprint === expectedFingerprint) {
      return;
    }
    throw new Error(
      `Render inputs for '${workflowId}' changed (${actualFingerprint}, expected ${expectedFingerprint}). ` +
        `Bump version in the definition module and update this expected fingerprint in the same change.`
    );
  }
);

function assertWorkflowYamlIsValid(workflowId: string, yamlContent: string): void {
  let parsedYaml: unknown;
  try {
    parsedYaml = parse(yamlContent);
  } catch (error) {
    throw new Error(
      `Managed workflow '${workflowId}' has invalid YAML: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }

  const validationResult = ManagedWorkflowSchema.safeParse(parsedYaml);
  if (!validationResult.success) {
    throw new Error(
      `Managed workflow '${workflowId}' failed workflow schema validation: ${validationResult.error.message}`
    );
  }
}

const AI_AGENT_STEP_TYPE = 'ai.agent';
/** Attack Discovery's custom LLM step, which names its tier as a `with.feature_id` input. */
const ATTACK_DISCOVERY_RUN_STEP_TYPE = 'security.attack-discovery.run';
const CONNECTOR_ID_BY_FEATURE = 'connector-id-by-feature';
const FEATURE_ID = 'feature_id';
const PLUGIN_ID = 'plugin-id';
const AGGREGATE_BY = 'aggregate-by';
/** Mirrors ALERTZERO_INFERENCE_PARENT_FEATURE_ID; @kbn/alertzero-common is not a dependency here. */
const ALERTZERO_ROLLUP_ID = 'alertzero_parent';
/**
 * Mirrors the three ALERTZERO_*_INFERENCE_FEATURE_IDs, for the same reason as the rollup id above.
 * Matching the exact set matters: an unregistered id resolves to the deployment default at runtime
 * exactly as an absent one does, so accepting any string would let a typo through the guard.
 */
const ALERTZERO_TIER_IDS = new Set([
  'alertzero_efficient',
  'alertzero_frontier',
  'alertzero_balanced',
]);

/**
 * Collects steps of a given type from anywhere in a parsed workflow, walking the whole tree rather
 * than the step containers known today so nesting added later (`foreach`, `if`/`else`, `parallel`
 * branches, `switch` cases) is covered without touching this.
 */
function collectStepsOfType(
  stepType: string,
  node: unknown,
  collected: Array<Record<string, unknown>> = []
): Array<Record<string, unknown>> {
  if (Array.isArray(node)) {
    for (const item of node) {
      collectStepsOfType(stepType, item, collected);
    }
    return collected;
  }

  if (node !== null && typeof node === 'object') {
    const candidate = node as Record<string, unknown>;
    if (candidate.type === stepType) {
      collected.push(candidate);
    }
    for (const value of Object.values(candidate)) {
      collectStepsOfType(stepType, value, collected);
    }
  }

  return collected;
}

/**
 * A step is pinned when its connector field is a tier id, or a list that includes one.
 * The list form can lead with another feature and keeps the tier as the fallback.
 */
function namesAlertZeroTier(value: unknown): boolean {
  if (typeof value === 'string') {
    return ALERTZERO_TIER_IDS.has(value);
  }
  if (!Array.isArray(value)) {
    return false;
  }
  return value.some((entry) => typeof entry === 'string' && ALERTZERO_TIER_IDS.has(entry));
}

/** The tier a step names, whether it is an `ai.agent` field or a custom step's `with` input. */
function getNamedTier(step: Record<string, unknown>, field: string): unknown {
  if (field in step) {
    return step[field];
  }
  const withInputs = step.with;
  return withInputs !== null && typeof withInputs === 'object'
    ? (withInputs as Record<string, unknown>)[field]
    : undefined;
}

describe('managedWorkflowDefinitions', () => {
  it('contains unique workflow ids', () => {
    const ids = managedWorkflowDefinitions.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('contains the Security alert analysis workflow', () => {
    const ids = managedWorkflowDefinitions.map(({ id }) => id);
    expect(ids).toContain(SECURITY_ALERT_ANALYSIS_WORKFLOW_ID);
  });

  // Every user's workflow can execute these, so opening another one is a deliberate change here.
  it('opens only the AlertZero proposal bridge to unmanaged callers', () => {
    const ids = getManagedWorkflowDefinitions()
      .filter(({ callableFromUnmanaged }) => callableFromUnmanaged === true)
      .map(({ id }) => id);
    expect(ids).toEqual([ALERTZERO_CREATE_PROPOSAL_WORKFLOW_ID]);
  });

  it.each(managedDefinitionsById)('%s uses the reserved system- id prefix', (id) => {
    expect(id.startsWith('system-')).toBe(true);
  });

  it.each(managedDefinitionsById)('%s declares an explicit pluginId', (_id, definition) => {
    expect(typeof definition.pluginId).toBe('string');
    expect(definition.pluginId.trim()).not.toHaveLength(0);
  });

  it.each(managedDefinitionsById)(
    '%s declares a version that is a positive integer',
    (_id, definition) => {
      expect(typeof definition.version).toBe('number');
      expect(Number.isInteger(definition.version)).toBe(true);
      expect(definition.version).toBeGreaterThanOrEqual(1);
    }
  );

  it.each(managedDefinitionsById)('%s declares whether it is billable', (_id, definition) => {
    expect(typeof definition.billable).toBe('boolean');
  });

  it.each(managedDefinitionsById)(
    '%s defines exactly one source field: yaml xor yamlTemplate',
    (_id, definition) => {
      const hasYamlField = hasYaml(definition);
      const hasYamlTemplateField = hasYamlTemplate(definition);

      expect(hasYamlField || hasYamlTemplateField).toBe(true);
      expect(hasYamlField && hasYamlTemplateField).toBe(false);
    }
  );

  it('defines representative template values for every yamlTemplate workflow', () => {
    const templatedIds = managedTemplateDefinitionsById.map(([id]) => id).sort();
    const representedIds = Object.keys(templateRepresentativeValuesById).sort();

    expect(representedIds).toEqual(templatedIds);
  });

  it('only defines template variants for yamlTemplate workflows', () => {
    const templatedIds = new Set(managedTemplateDefinitionsById.map(([id]) => id));

    expect(Object.keys(templateVariantValuesById).filter((id) => !templatedIds.has(id))).toEqual(
      []
    );
  });

  it.each(renderCases)(
    '%s parses and validates as a workflow definition',
    (id, definition, values) => {
      const renderedYaml = renderWorkflowYaml(definition, values);
      assertWorkflowYamlIsValid(id, renderedYaml);
    }
  );

  // Mirrors the editor's Run validation (POST /api/workflows/test): every elasticsearch.* and kibana.*
  // step's `with` must satisfy the connector paramsSchema from spec/elasticsearch or spec/kibana; a
  // stored `valid: true` does not cover it. Issues that only come from whole-string {{ }} / ${{ }}
  // values or {% %} tags are skipped, as parseWorkflowYamlToJSON does, including a union that one
  // branch satisfies once those are set aside. The generic request steps have no package connector,
  // so they are checked against the input schema their editor contract uses.
  it.each(renderCases)(
    '%s elasticsearch and kibana steps satisfy the connector params schema',
    (_id, definition, values) => {
      // The raw parse is walked (not ManagedWorkflowSchema.parse) so zod stripping cannot hide a
      // `with` key, and because the schema types settings.on-failure.fallback as BaseStep[], which
      // visitNestedSteps does not accept.
      const parsed = parse(renderWorkflowYaml(definition, values)) as {
        steps: WorkflowStep[];
        settings?: { 'on-failure'?: { fallback?: WorkflowStep[] } };
      };
      const failures: Array<{ path: string; issuePaths: string[]; error: string }> = [];

      const visitor = ({ step, path }: VisitNestedStepEntry) => {
        if (!step.type.startsWith('elasticsearch.') && !step.type.startsWith('kibana.')) {
          return;
        }
        // The editor accepts the legacy Kibana type names, such as `kibana.getCaseDefaultSpace`.
        const stepType = resolveKibanaStepTypeAlias(step.type);
        const paramsSchema =
          requestStepParamsSchemas.get(stepType) ?? connectorsByType.get(stepType)?.paramsSchema;
        if (!paramsSchema) {
          failures.push({
            path,
            issuePaths: [],
            error: `Unknown step type '${step.type}': add a package connector, or an entry to requestStepParamsSchemas for a generic request step`,
          });
          return;
        }

        const params = (step as { with?: unknown }).with;
        // An absent `with` is `{}`, but an explicit `with: null` is kept: the editor rejects it for
        // schemas that accept `{}`.
        const result = paramsSchema.safeParse(params === undefined ? {} : params);
        if (result.success) {
          return;
        }

        // An empty issue path is `with` itself, so a template that supplies the whole `with`
        // (`with: "${{ inputs.request }}"`) is skipped, as in the editor.
        const survivingIssues = result.error.issues.filter(
          (issue) => !isIssueOnTemplateValue(issue, params)
        );

        if (survivingIssues.length > 0) {
          failures.push({
            path,
            issuePaths: survivingIssues.map((issue) => issue.path.map(String).join('.')),
            error: `${z.prettifyError(new z.ZodError(survivingIssues))}\n${getFailureHint(stepType)}`,
          });
        }
      };

      visitNestedSteps(parsed.steps, visitor);
      const fallback = parsed.settings?.['on-failure']?.fallback;
      if (Array.isArray(fallback)) {
        visitNestedSteps(fallback, visitor);
      }

      expect(failures).toEqual([]);
    }
  );

  // Asset criticality is the customer's to set: appearing in an attack does not change how much an
  // identity matters. No managed workflow, including the Workers, may write it, so a change has to
  // be made by an analyst in Entity Analytics. Templated definitions are rendered first: their
  // `yamlTemplate` is a function, so the text to scan only exists after it runs.
  it.each(managedDefinitionsById)('%s never writes asset criticality', (_id, definition) => {
    expect(renderWorkflowYaml(definition)).not.toMatch(
      /api\/asset_criticality|entityStore\.updateAssetCriticality/
    );
  });

  // Static workflows install without a user request, and creating or changing a service-account
  // binding needs one (with manage_security, in a specific space). A static definition that set
  // `run_as` would only fail when it is installed, so it fails here instead.
  it.each(staticDefinitionsById)('%s does not bind a service account', (_id, definition) => {
    expect(parse(renderWorkflowYaml(definition))?.settings?.run_as).toBeUndefined();
  });

  it.each(templateRenderCases)('%s yamlTemplate renders cleanly', (id, definition, values) => {
    const renderedYaml = renderWorkflowYaml(definition, values);

    expect(typeof renderedYaml).toBe('string');
    expect(renderedYaml.trim()).not.toHaveLength(0);
    expect(renderedYaml).not.toContain('undefined');
    // A token the template map never replaces stays behind as a valid YAML
    // string, so it survives schema validation and ships a workflow pointing
    // at the literal placeholder. Only a mismatch between the yaml text and
    // the token keys can cause this, and nothing else would catch it.
    expect(renderedYaml.match(UNREPLACED_TOKEN_PATTERN) ?? []).toEqual([]);
    assertWorkflowYamlIsValid(id, renderedYaml);
  });

  // An installed document's definition hash is the hash of the YAML its values render, so a render
  // that varies between calls (a timestamp, a random or v4 uuid) moves the hash on every
  // reconciliation and the document reinstalls each time. Values that are stable in one process
  // but differ per instance, such as the timezone, locale or environment, are not caught here.
  describe('deterministic rendering', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it.each(templateRenderCases)(
      '%s yamlTemplate renders the same YAML for the same values at different times',
      (_id, definition, values) => {
        jest.setSystemTime(new Date('2020-01-01T00:00:00.000Z'));
        const firstRender = renderWorkflowYaml(definition, values);
        jest.setSystemTime(new Date('2030-06-15T12:34:56.789Z'));
        const secondRender = renderWorkflowYaml(definition, values);

        expect(secondRender).toBe(firstRender);
      }
    );
  });

  // An ai.agent step naming no model is accepted by the schema and runs on whatever the
  // deployment-wide default is, so the operator's tier choice is silently ignored and nothing
  // else fails. Requiring the pin here is deliberately stricter than the schema: a step that
  // genuinely must take its connector elsewhere has to change this test, which puts the
  // exception in front of a reviewer instead of leaving it invisible.
  it.each(alertZeroDefinitionsById)(
    '%s resolves every ai.agent step through an inference feature',
    (id, definition) => {
      const aiAgentSteps = collectStepsOfType(
        AI_AGENT_STEP_TYPE,
        parse(renderWorkflowYaml(definition))
      );
      const unpinnedStepNames = aiAgentSteps
        .filter((step) => !namesAlertZeroTier(step[CONNECTOR_ID_BY_FEATURE]))
        .map((step) => (typeof step.name === 'string' ? step.name : '<unnamed>'));

      expect(unpinnedStepNames).toEqual([]);
    }
  );

  // Attack Discovery's LLM call is a custom step rather than `ai.agent`, so the guard above cannot
  // see it: it names its tier as a `with.feature_id` input. Dropping or mistyping that input fails
  // exactly as silently, and puts scheduled Attack Discovery back on the deployment-wide default.
  it.each(alertZeroDefinitionsById)(
    '%s resolves every Attack Discovery run step through an inference feature',
    (id, definition) => {
      const runSteps = collectStepsOfType(
        ATTACK_DISCOVERY_RUN_STEP_TYPE,
        parse(renderWorkflowYaml(definition))
      );
      const unpinnedStepNames = runSteps
        .filter((step) => !namesAlertZeroTier(getNamedTier(step, FEATURE_ID)))
        .map((step) => (typeof step.name === 'string' ? step.name : '<unnamed>'));

      expect(unpinnedStepNames).toEqual([]);
    }
  );

  // Same failure mode as the tier pin: a step with no plugin-id falls back to the default Agent
  // Builder attribution, so its spend leaves AlertZero's rollup without anything failing.
  it.each(alertZeroDefinitionsById)(
    '%s attributes every ai.agent step to a Worker and the AlertZero rollup',
    (id, definition) => {
      const aiAgentSteps = collectStepsOfType(
        AI_AGENT_STEP_TYPE,
        parse(renderWorkflowYaml(definition))
      );
      const unattributedStepNames = aiAgentSteps
        .filter(
          (step) =>
            typeof step[PLUGIN_ID] !== 'string' || step[AGGREGATE_BY] !== ALERTZERO_ROLLUP_ID
        )
        .map((step) => (typeof step.name === 'string' ? step.name : '<unnamed>'));

      expect(unattributedStepNames).toEqual([]);
    }
  );
});
