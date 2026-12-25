/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Condition } from '@kbn/streamlang';
import { collectValues as collect, newestValue } from './field_retention_operations';
import type {
  EntityDefinitionManagedBy,
  FieldEvaluation,
  ManagedEntityDefinitionWithoutId,
} from './entity_schema';
import { PLUGIN_ID } from '../../plugin_id';
import {
  ENTITY_SOURCE_FIELD_EVALUATION,
  getCommonFieldDescriptions,
  getEntityFieldsDescriptions,
  isNotEmptyCondition,
} from './common_fields';
import { AI_AGENT_TELEMETRY_SERVICE_NAMES } from './ai_agent_names';

/** The agent's name as Elastic Defend tags it on every event in the agent's process tree. */
export const AI_AGENT_NAME_FIELD = 'process.ai_agent.name';

/** The canonical name of an agent on a device, after the one list of agent names is applied. */
export const AI_AGENT_CANONICAL_NAME_FIELD = 'ai_agent.name';

/** The platform an agent's ID is unique in. */
export const AI_AGENT_NAMESPACE_FIELD = 'entity.namespace';

/** Where an agent runs, the dimension AI security vendors split their agent inventories by. */
export const AI_AGENT_SUB_TYPE = {
  /** On a device, such as Claude Code on a laptop. */
  Endpoint: 'endpoint',
  /** Inside a SaaS product, such as a ChatGPT Enterprise custom agent or an Agent 365 agent. */
  Saas: 'saas',
  /** On a cloud provider's agent runtime, such as AWS Bedrock AgentCore. */
  Cloud: 'cloud',
} as const;

export const AI_AGENT_NAMESPACE = {
  /** An agent on a device. Its ID is scoped by `host.id` instead. */
  Local: 'local',
  OpenAi: 'openai',
  Microsoft365: 'microsoft_365',
  ElasticAgentBuilder: 'elastic_agent_builder',
  Aws: 'aws',
} as const;

const GEN_AI_AGENT_ID_FIELD = 'gen_ai.agent.id';
/** Agent Builder writes OpenTelemetry spans, whose attributes stay under `attributes` in _source. */
const AGENT_BUILDER_AGENT_ID_FIELD = 'attributes.gen_ai.agent.id';
const AGENT_BUILDER_DATASET = 'agent_builder.otel';
const AGENTCORE_RUNTIME_APPLICATION_LOGS_DATASET = 'aws_bedrock_agentcore.runtime_application_logs';
const AGENTCORE_RUNTIME_LOGS_DATASET = 'aws_bedrock_agentcore.runtime_logs';
const AGENTCORE_RUNTIME_ARN_FIELD = 'aws.bedrock_agentcore.resource_arn';
const AGENTCORE_RUNTIME_ID_FIELD = 'aws.bedrock_agentcore.runtime_logs.agent_runtime_id';
/** The ARN prefix of an AgentCore runtime; an ID composition can't start with a literal, so it's a field. */
const AGENTCORE_RUNTIME_ARN_PREFIX_FIELD = 'ai_agent.runtime_arn_prefix';
const AGENTCORE_RUNTIME_ARN_PREFIX = 'arn:aws:bedrock-agentcore';
/** Microsoft 365 records an all-zeros agent ID when a person, not an agent, made the call. */
const EMPTY_AGENT_ID = '00000000-0000-0000-0000-000000000000';

/** The integrations whose `gen_ai.agent.id` is unique within one platform, by `event.module`. */
const SAAS_AGENT_MODULES = {
  openai_chatgpt_enterprise: AI_AGENT_NAMESPACE.OpenAi,
  o365: AI_AGENT_NAMESPACE.Microsoft365,
} as const;

const anyOf = (field: string, values: readonly string[]): Condition => ({
  or: values.map((value) => ({ field, eq: value })),
});

const telemetryServiceNames = Object.keys(AI_AGENT_TELEMETRY_SERVICE_NAMES);

/** A device-bound agent: Defend's tag, or an agent's own telemetry that names its host. */
const endpointGate: Condition = {
  and: [
    isNotEmptyCondition('host.id'),
    {
      or: [isNotEmptyCondition(AI_AGENT_NAME_FIELD), anyOf('service.name', telemetryServiceNames)],
    },
  ],
};

const saasGate: Condition = {
  and: [
    isNotEmptyCondition(GEN_AI_AGENT_ID_FIELD),
    { field: GEN_AI_AGENT_ID_FIELD, neq: EMPTY_AGENT_ID },
    anyOf('event.module', Object.keys(SAAS_AGENT_MODULES)),
  ],
};

const agentBuilderGate: Condition = {
  and: [
    { field: 'data_stream.dataset', eq: AGENT_BUILDER_DATASET },
    isNotEmptyCondition(AGENT_BUILDER_AGENT_ID_FIELD),
    isNotEmptyCondition('data_stream.namespace'),
  ],
};

const agentCoreRuntimeApplicationLogsGate: Condition = {
  and: [
    { field: 'data_stream.dataset', eq: AGENTCORE_RUNTIME_APPLICATION_LOGS_DATASET },
    isNotEmptyCondition(AGENTCORE_RUNTIME_ARN_FIELD),
  ],
};

/** Runtime logs carry the runtime ID, not its ARN, so the ARN is rebuilt from region and account. */
const agentCoreRuntimeLogsGate: Condition = {
  and: [
    { field: 'data_stream.dataset', eq: AGENTCORE_RUNTIME_LOGS_DATASET },
    isNotEmptyCondition(AGENTCORE_RUNTIME_ID_FIELD),
    isNotEmptyCondition('cloud.region'),
    isNotEmptyCondition('cloud.account.id'),
  ],
};

const identityFieldEvaluations: FieldEvaluation[] = [
  {
    // The platform the agent's ID is unique in, from the integration that sent the record.
    destination: AI_AGENT_NAMESPACE_FIELD,
    sources: [
      { field: 'event.module' },
      { firstChunkOfField: 'data_stream.dataset', splitBy: '.' },
    ],
    fallbackValue: null,
    whenClauses: [
      { condition: endpointGate, then: AI_AGENT_NAMESPACE.Local },
      ...Object.entries(SAAS_AGENT_MODULES).map(([module, namespace]) => ({
        sourceMatchesAny: [module],
        then: namespace,
      })),
      { sourceMatchesAny: ['agent_builder'], then: AI_AGENT_NAMESPACE.ElasticAgentBuilder },
      { sourceMatchesAny: ['aws', 'aws_bedrock_agentcore'], then: AI_AGENT_NAMESPACE.Aws },
    ],
  },
  {
    // Defend's name is canonical and passes through; telemetry spellings map onto it.
    destination: AI_AGENT_CANONICAL_NAME_FIELD,
    sources: [{ field: AI_AGENT_NAME_FIELD }],
    fallbackValue: null,
    whenClauses: [
      {
        condition: { not: isNotEmptyCondition(AI_AGENT_NAME_FIELD) },
        then: { field: 'service.name', mapping: { ...AI_AGENT_TELEMETRY_SERVICE_NAMES } },
      },
    ],
  },
  {
    // Read by getEntityFieldsDescriptions('ai_agent') into entity.sub_type.
    destination: 'ai_agent.entity.sub_type',
    sources: [{ field: AI_AGENT_NAMESPACE_FIELD }],
    fallbackValue: null,
    whenClauses: [
      { sourceMatchesAny: [AI_AGENT_NAMESPACE.Local], then: AI_AGENT_SUB_TYPE.Endpoint },
      {
        sourceMatchesAny: [
          AI_AGENT_NAMESPACE.OpenAi,
          AI_AGENT_NAMESPACE.Microsoft365,
          AI_AGENT_NAMESPACE.ElasticAgentBuilder,
        ],
        then: AI_AGENT_SUB_TYPE.Saas,
      },
      { sourceMatchesAny: [AI_AGENT_NAMESPACE.Aws], then: AI_AGENT_SUB_TYPE.Cloud },
    ],
  },
  {
    // Set only on AgentCore runtime logs, which name the runtime by ID and not by ARN.
    destination: AGENTCORE_RUNTIME_ARN_PREFIX_FIELD,
    sources: [{ field: AGENTCORE_RUNTIME_ID_FIELD }],
    fallbackValue: null,
    whenClauses: [
      {
        condition: isNotEmptyCondition(AGENTCORE_RUNTIME_ID_FIELD),
        then: AGENTCORE_RUNTIME_ARN_PREFIX,
      },
    ],
  },
  {
    // The name a record gives the agent. Records that name none fall back to the ID after STATS,
    // so a name from any record wins over the ID from the newest one.
    destination: 'entity.name',
    sources: [
      { field: AI_AGENT_CANONICAL_NAME_FIELD },
      { field: 'gen_ai.agent.name' },
      { field: 'attributes.gen_ai.agent.name' },
      { field: 'aws.bedrock_agentcore.agent_name' },
      { field: AGENTCORE_RUNTIME_ID_FIELD },
    ],
    fallbackValue: null,
    whenClauses: [],
  },
];

/**
 * An AI agent, wherever it runs. `entity.sub_type` says where:
 *
 * - `endpoint`: an AI application on a device, such as Claude Code on a laptop. One entity per
 *   agent name and host, shared by everyone who runs it there. From Elastic Defend's
 *   `process.ai_agent.*`, or from an agent's own telemetry when it names the host.
 * - `saas`: an agent inside a SaaS product, keyed on the product's ID for it and the platform:
 *   ChatGPT Enterprise custom agents and GPTs, Microsoft Agent 365 and Copilot Studio agents, and
 *   Elastic Agent Builder agents, which are also scoped by space.
 * - `cloud`: an AWS Bedrock AgentCore runtime, keyed on its ARN.
 *
 * The signed-in account and the OS users are collected for display only and are not part of any
 * identity: an account follows a person across devices, and a child process can run as another
 * OS user.
 */
export const aiAgentEntityDefinition: ManagedEntityDefinitionWithoutId & {
  managedBy: EntityDefinitionManagedBy;
} = {
  type: 'ai_agent',
  managedBy: { kind: 'plugin', id: PLUGIN_ID },
  name: 'AI Agent',
  description:
    'An AI agent on a device, in a SaaS product or on a cloud agent runtime. entity.sub_type says which.',
  identityField: {
    fieldEvaluations: identityFieldEvaluations,
    euidRanking: {
      branches: [
        {
          when: { field: AI_AGENT_NAMESPACE_FIELD, eq: AI_AGENT_NAMESPACE.Local },
          ranking: [[{ field: AI_AGENT_CANONICAL_NAME_FIELD }, { sep: '@' }, { field: 'host.id' }]],
        },
        {
          when: { field: AI_AGENT_NAMESPACE_FIELD, eq: AI_AGENT_NAMESPACE.ElasticAgentBuilder },
          ranking: [
            [
              { field: AGENT_BUILDER_AGENT_ID_FIELD },
              { sep: '@' },
              { field: 'data_stream.namespace' },
              { sep: '@' },
              { field: AI_AGENT_NAMESPACE_FIELD },
            ],
          ],
        },
        {
          when: anyOf(AI_AGENT_NAMESPACE_FIELD, Object.values(SAAS_AGENT_MODULES)),
          ranking: [
            [{ field: GEN_AI_AGENT_ID_FIELD }, { sep: '@' }, { field: AI_AGENT_NAMESPACE_FIELD }],
          ],
        },
        {
          when: { field: 'data_stream.dataset', eq: AGENTCORE_RUNTIME_APPLICATION_LOGS_DATASET },
          ranking: [[{ field: AGENTCORE_RUNTIME_ARN_FIELD }]],
        },
        {
          when: { field: 'data_stream.dataset', eq: AGENTCORE_RUNTIME_LOGS_DATASET },
          ranking: [
            [
              { field: AGENTCORE_RUNTIME_ARN_PREFIX_FIELD },
              { sep: ':' },
              { field: 'cloud.region' },
              { sep: ':' },
              { field: 'cloud.account.id' },
              { sep: ':runtime/' },
              { field: AGENTCORE_RUNTIME_ID_FIELD },
            ],
          ],
        },
      ],
    },
    documentsFilter: {
      or: [
        endpointGate,
        saasGate,
        agentBuilderGate,
        agentCoreRuntimeApplicationLogsGate,
        agentCoreRuntimeLogsGate,
      ],
    },
  },
  extraction: {
    entityTypeFallback: 'AI Agent',
    // No additional condition: the documents filter admits only records that name one agent.
    creatableFromSingleDocument: {},
    fieldEvaluations: [ENTITY_SOURCE_FIELD_EVALUATION],
    // An agent no record names is shown by the platform's ID for it.
    whenConditionTrueSetFieldsAfterStats: [GEN_AI_AGENT_ID_FIELD, AGENT_BUILDER_AGENT_ID_FIELD].map(
      (idField) => ({
        condition: {
          and: [{ not: isNotEmptyCondition('entity.name') }, isNotEmptyCondition(idField)],
        },
        fields: { 'entity.name': { source: idField } },
      })
    ),
    fields: [
      newestValue({ source: 'entity.name' }),
      newestValue({ source: AI_AGENT_NAMESPACE_FIELD }),
      newestValue({ source: AI_AGENT_CANONICAL_NAME_FIELD }),

      // On a device
      newestValue({ source: AI_AGENT_NAME_FIELD }),
      collect({ source: 'process.ai_agent.email' }),
      newestValue({ source: 'host.id' }),
      newestValue({ source: 'host.name' }),
      collect({ source: 'host.os.type' }),
      newestValue({ source: 'host.os.platform' }),
      newestValue({ source: 'service.name' }),

      // In a SaaS product
      newestValue({ source: GEN_AI_AGENT_ID_FIELD }),
      newestValue({ source: 'gen_ai.agent.name' }),
      newestValue({ source: 'gen_ai.agent.description' }),
      collect({ source: 'gen_ai.provider.name' }),
      // Kept for the ID outside ES|QL; ES|QL also resolves the span's attributes as gen_ai.agent.*.
      newestValue({ source: AGENT_BUILDER_AGENT_ID_FIELD }),
      newestValue({ source: 'data_stream.namespace' }),
      collect({ source: 'organization.id' }),

      // On a cloud agent runtime
      newestValue({ source: AGENTCORE_RUNTIME_ARN_FIELD }),
      newestValue({ source: AGENTCORE_RUNTIME_ID_FIELD }),
      newestValue({ source: 'aws.bedrock_agentcore.agent_name' }),
      newestValue({ source: 'cloud.provider' }),
      newestValue({ source: 'cloud.region' }),
      newestValue({ source: 'cloud.account.id' }),

      collect({ source: 'user.name' }),

      ...getCommonFieldDescriptions('ai_agent'),
      ...getEntityFieldsDescriptions('ai_agent'),
    ],
  },
} as const satisfies ManagedEntityDefinitionWithoutId;
