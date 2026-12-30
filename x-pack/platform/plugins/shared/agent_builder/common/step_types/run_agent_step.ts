/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';
import { StepCategory } from '@kbn/workflows';
import { JsonModelSchema } from '@kbn/workflows/spec/schema/common/json_model_schema';
import { i18n } from '@kbn/i18n';
import { capitalize } from 'lodash';
import type { ApiTarget } from '@kbn/agent-builder-common';
import { apiSelectorsByTarget } from '@kbn/agent-builder-common/apis/known_apis';
import { authorNameSchema } from '../workflows/author_name_schema';
import {
  CONNECTOR_ID_BY_FEATURE_CONFLICT_MESSAGE_WORKFLOW,
  CONNECTOR_OR_INFERENCE_ID_CONFLICT_MESSAGE_WORKFLOW,
  normalizeOptionalConnectorOrInferenceParam,
} from '../resolve_connector_or_inference_id';
import { normalizeOptionalStringParam } from '../normalize_optional_string_param';

/**
 * Step type ID for the agentBuilder run agent step.
 */
export const RunAgentStepTypeId = 'ai.agent';

// Enumerating every selector (rather than validating a pattern) is what lets monaco-yaml drive
// both completion and diagnostics for this field off the generated JSON Schema.
const apiSelectorArraySchema = (target: ApiTarget, exampleApi: string) => {
  const targetLabel = capitalize(target);
  const exampleNamespace = exampleApi.split('.')[0];
  return z
    .array(
      z.enum(apiSelectorsByTarget[target], {
        error: (issue) => `Unknown ${targetLabel} API identifier "${issue.input}".`,
      })
    )
    .max(100)
    .optional()
    .describe(
      `${targetLabel} APIs pre-approved for this step. Each entry is an exact identifier formed from ` +
        `the namespace and name (e.g. "${exampleApi}"), a namespace wildcard (e.g. ` +
        `"${exampleNamespace}.*"), or "*" for every ${targetLabel} API.`
    );
};

/**
 * Input schema for the run agent step.
 */
export const InputSchema = lazySchema(() =>
  z.object({
    /**
     * output schema for the run agent step, if provided agent will return structured output
     */
    schema: JsonModelSchema.optional().describe('The schema for the output of the agent.'),
    /**
     * The user input message to send to the agent.
     */
    message: z.string().describe('The user input message to send to the agent.'),
    /**
     * EIS prompt template id. Used only when the resolved connector's
     * `capabilities.templates.policy` is `required`. Otherwise the step ignores
     * these fields and runs the agent with `message`. The id starts with a dot.
     */
    template_id: z
      .string()
      .max(128)
      .optional()
      .describe(
        'Pinned EIS prompt template id, including the leading dot. Sent instead of the message when the connector requires templates.'
      ),
    template_version: z
      .number()
      .int()
      .positive()
      .max(1_000_000)
      .optional()
      .describe(
        'Pinned EIS prompt template version. Required with template_id when the connector requires templates.'
      ),
    template_variables: z
      .record(z.string(), z.unknown())
      .optional()
      .describe(
        'Variables for template_id. Ignored when the connector does not require a template.'
      ),
    /**
     * Optional attachments to provide to the agent.
     */
    attachments: z
      .array(
        z
          .object({
            /**
             * Optional unique identifier for the attachment.
             */
            id: z.string().optional(),
            /**
             * Type of the attachment (e.g., "security.alert").
             */
            type: z.string(),
            /**
             * Data payload of the attachment, specific to the attachment type.
             * Required unless `origin` is provided.
             */
            data: z.record(z.string(), z.any()).optional(),
            /**
             * Origin string (e.g. saved object ID) for by-reference attachments; resolved at send time when `data` is omitted.
             */
            origin: z.string().optional(),
            /**
             * Human-readable description, shown to the agent and used as the attachment's label in the UI.
             */
            description: z.string().optional(),
            /**
             * When true, the attachment will not be displayed in the UI.
             */
            hidden: z.boolean().optional(),
          })
          .refine((a) => a.data !== undefined || a.origin !== undefined, {
            message: 'Each attachment must include either data or origin',
          })
      )
      .optional()
      .describe('Optional attachments to provide to the agent.'),
    /**
     * Optional existing conversation id to continue a previous conversation.
     */
    conversation_id: z
      .string()
      .optional()
      .describe('Optional existing conversation ID to continue a previous conversation.'),
    author_name: authorNameSchema,
    /**
     * Optional arbitrary key-value tags stored with the underlying agent execution, searchable
     * via the execution service's findExecutions. Lets a caller that doesn't yet know the
     * execution's (auto-generated) id look it up by a tag it does know — e.g. the workflow
     * execution id — to follow the agent's live event stream (tool calls, reasoning, custom UI
     * events) while this step is still running, instead of waiting for the step to complete.
     */
    metadata: z
      .record(z.string().max(512), z.string().max(1024))
      .optional()
      .describe(
        'Optional key-value tags stored with the underlying agent execution and searchable via findExecutions. Callers that need to discover the execution id before this step completes (e.g. to follow it live) can tag it with a value they already know and look it up by that tag.'
      ),
    /**
     * Optional pre-approvals for actions the agent would otherwise refuse for want of a live user
     * to confirm them. A workflow has no live user, so anything requiring confirmation is refused
     * unless it is granted here.
     */
    approvals: z
      .object({
        auto_approved_apis: z
          .strictObject({
            elasticsearch: apiSelectorArraySchema('elasticsearch', 'indices.create'),
            kibana: apiSelectorArraySchema('kibana', 'alerting.delete-alerting-rule-id'),
          })
          .optional()
          .describe(
            'Elasticsearch and Kibana write APIs that the agent can call in this step without asking for confirmation. A write API creates, modifies, or deletes data.'
          ),
      })
      .optional()
      .describe(
        "Actions pre-approved for this step, which the agent may then take without a user confirmation. The grant covers this step execution and the sub-agents it spawns, and adds to any defaults stored in the agent's configuration."
      ),
    /**
     * Optional runtime overrides for the agent configuration. These replace the corresponding
     * fields in the stored agent configuration for this step execution only.
     */
    configuration_overrides: z
      .object({
        instructions: z
          .string()
          .max(2048)
          .optional()
          .describe('Custom instructions for the agent, replacing the stored instructions.'),
        tools: z
          .array(
            z.object({
              tool_ids: z.array(z.string().max(100)).describe('Tool IDs to enable.'),
            })
          )
          .max(50)
          .optional()
          .describe('Tool selection to enable for this execution, replacing the stored tool list.'),
        skill_ids: z
          .array(z.string().max(100))
          .max(50)
          .optional()
          .describe(
            'Skill IDs to enable for this execution, replacing the stored skill list. Note: only fully restricts the available skill set when enable_elastic_capabilities is also set to false.'
          ),
        enable_elastic_capabilities: z
          .boolean()
          .optional()
          .describe('Whether to enable built-in Elastic skills for this execution.'),
      })
      .optional()
      .describe(
        'Runtime configuration overrides applied to this step execution only. Each provided field replaces the corresponding field in the stored agent configuration.'
      ),
  })
);

/**
 * Output schema for the run agent step.
 */
export const OutputSchema = z.object({
  message: z
    .string()
    .describe(
      'The text response from the agent. When schema is provided, contains a string version of the structured output'
    ),
  structured_output: z
    .any()
    .optional()
    .describe('The structured output from the agent. Only here when schema was provided'),
  conversation_id: z
    .string()
    .optional()
    .describe(
      'Conversation ID associated with this step execution. Present when the step created or updated a conversation.'
    ),
  metadata: z
    .object({
      usage: z.object({
        connectorId: z
          .string()
          .max(512)
          .optional()
          .describe('Id of the LLM connector used for this step, when reported by the model.'),
        inputTokens: z.number().describe('Total input tokens consumed across all LLM rounds.'),
        outputTokens: z.number().describe('Total output tokens produced across all LLM rounds.'),
        cachedTokens: z
          .number()
          .optional()
          .describe('Cached input tokens reused across all LLM rounds. Subset of inputTokens.'),
        totalTokens: z.number().describe('Sum of input and output tokens across all LLM rounds.'),
      }),
    })
    .describe('Step execution metadata, including token usage across all LLM rounds.')
    .optional(),
});

/**
 * Validation message shown when `aggregate-by` is set without a `plugin-id`. The parent
 * rollup id (`aggregateBy`) is only meaningful alongside the billing attribution id (`pluginId`).
 */
export const AGGREGATE_BY_REQUIRES_PLUGIN_ID_MESSAGE =
  '`aggregate-by` can only be set when `plugin-id` is also set.';

/**
 * Validation message shown when `ephemeral` is combined with `create-conversation`: a run that
 * stores nothing cannot create a conversation.
 */
export const EPHEMERAL_WITH_CREATE_CONVERSATION_MESSAGE =
  '`ephemeral` cannot be combined with `create-conversation`.';

/**
 * Config schema for the run agent step.
 */
export const ConfigSchema = lazySchema(() =>
  z
    .object({
      'agent-id': z
        .string()
        .optional()
        .describe(
          'The ID of the agent to run. Defaults to the Elastic AI agent for new conversations. For existing conversations, omit this field or specify the conversation’s agent ID. A different agent ID is only allowed when `ephemeral` is `true`.'
        ),
      /**
       * The ID of the connector to use for model routing. Mutually exclusive with `inference-id`.
       */
      'connector-id': z
        .string()
        .optional()
        .describe(
          'The ID of the connector to use. Defaults to the default GenAI connector. Mutually exclusive with `inference-id`.'
        ),
      /**
       * Inference endpoint ID for model routing (alias for the same internal id as connector-id).
       */
      'inference-id': z
        .string()
        .optional()
        .describe(
          'The inference endpoint ID to use. Mutually exclusive with `connector-id`; defaults apply when both are omitted.'
        ),
      /**
       * Model Management feature id, or a priority list of them. The step runs on the
       * winning feature: its configured model and reasoning are used.
       * A single id is mutually exclusive with `connector-id` and `inference-id`.
       * In a list, an unregistered id is skipped. A listed feature conflicts with
       * an explicit connector only when a model is configured for it.
       */
      'connector-id-by-feature': z
        .union([z.string().max(255), z.array(z.string().max(255)).max(8)])
        .optional()
        .describe(
          "A Model Management feature id, or an ordered list of them. The step runs on the first id that has a model configured for it: the feature's configured model and reasoning are used, and `reasoning-level` is ignored. An id that is not registered, or has no configured model, is skipped and the next id is tried. A configured feature is mutually exclusive with `connector-id` and `inference-id`. A list where every id misses is not a conflict."
        ),
      /**
       * When true, create/persist a conversation and associate it with the executing user.
       * If conversation_id is provided, this can auto-create the conversation with that id if it does not exist.
       */
      'create-conversation': z
        .boolean()
        .optional()
        .describe('When true, creates a conversation for the step.'),
      /**
       * When true, newly created conversations are public so other users who can use the
       * underlying agent can list, view, and continue them. Ignored when continuing an
       * existing conversation. Defaults to private.
       */
      'public-conversation': z
        .boolean()
        .optional()
        .describe(
          'When true, newly created conversations are public to users who can use the agent. Defaults to private. Ignored when continuing an existing conversation.'
        ),
      /**
       * When true, the run writes nothing to a conversation. With `conversation_id`, the conversation
       * is loaded as context but not modified.
       */
      ephemeral: z
        .boolean()
        .optional()
        .describe(
          'When true, the run writes nothing to a conversation: no conversation is created and, with conversation_id, the conversation is loaded as context but not modified (no message, round, metadata or workspace change). Defaults to false.'
        ),
      /**
       * Connector telemetry feature id used to attribute this step's LLM calls for billing
       * (sets `metadata.connectorTelemetry.pluginId`). When omitted, the default Agent Builder
       * attribution is used.
       */
      'plugin-id': z
        .string()
        .max(255)
        .optional()
        .describe(
          "The feature id to attribute this step's LLM calls to for billing (connector telemetry pluginId)."
        ),
      'product-solution': z
        .string()
        .max(255)
        .optional()
        .describe(
          'The product solution to attribute this step to. Ignored when `plugin-id` is not set.'
        ),
      'product-feature': z
        .string()
        .max(255)
        .optional()
        .describe(
          'The product feature to attribute this step to. Ignored when `plugin-id` is not set.'
        ),
      /**
       * Parent feature id used to roll up this step's LLM token usage under a parent feature
       * (sets `metadata.connectorTelemetry.aggregateBy`). Only used when `plugin-id` is set.
       */
      'aggregate-by': z
        .string()
        .max(255)
        .optional()
        .describe(
          "The parent feature id to group this step's LLM token usage under (connector telemetry aggregateBy)."
        ),
      /**
       * Maximum response size for this workflow step. Also used as the connector
       * response content length limit (`maxContentLength`) for the step's LLM
       * calls, including streamed completions.
       */
      'max-step-size': z
        .string()
        .max(32)
        .optional()
        .describe('Maximum response size for this workflow step.'),
      /**
       * Reasoning level the model should use. Only applied on an explicit connector: a
       * feature selected through `connector-id-by-feature` owns its reasoning settings.
       */
      'reasoning-level': z
        .enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh'])
        .optional()
        .describe(
          "[tech preview] Reasoning effort level forwarded to the LLM for this step's calls. Support depends on the underlying model and provider. Ignored when the step runs on a `connector-id-by-feature` feature, whose configured reasoning is used instead."
        ),
    })
    .superRefine((cfg, ctx) => {
      const connector = normalizeOptionalConnectorOrInferenceParam(cfg['connector-id']);
      const inference = normalizeOptionalConnectorOrInferenceParam(cfg['inference-id']);
      // A list may sit beside connector-id. Whether an id conflicts is decided at
      // runtime, and only when that feature actually resolves a connector.
      const connectorByFeatureRaw = cfg['connector-id-by-feature'];
      const connectorByFeature =
        typeof connectorByFeatureRaw === 'string'
          ? normalizeOptionalStringParam(connectorByFeatureRaw)
          : undefined;
      if (connector !== undefined && inference !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: CONNECTOR_OR_INFERENCE_ID_CONFLICT_MESSAGE_WORKFLOW,
          path: ['connector-id'],
        });
      }
      if (
        connectorByFeature !== undefined &&
        (connector !== undefined || inference !== undefined)
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: CONNECTOR_ID_BY_FEATURE_CONFLICT_MESSAGE_WORKFLOW,
          path: ['connector-id-by-feature'],
        });
      }
      if (cfg['aggregate-by'] !== undefined && cfg['plugin-id'] === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: AGGREGATE_BY_REQUIRES_PLUGIN_ID_MESSAGE,
          path: ['aggregate-by'],
        });
      }
      if (cfg.ephemeral === true && cfg['create-conversation'] === true) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: EPHEMERAL_WITH_CREATE_CONVERSATION_MESSAGE,
          path: ['ephemeral'],
        });
      }
    })
);

export type RunAgentStepInputSchema = typeof InputSchema;
export type RunAgentStepOutputSchema = typeof OutputSchema;
export type RunAgentStepConfigSchema = typeof ConfigSchema;

/**
 * Common step definition for RunAgent step.
 * This is shared between server and public implementations.
 * Input and output types are automatically inferred from the schemas.
 */
export const runAgentStepCommonDefinition: CommonStepDefinition<
  RunAgentStepInputSchema,
  RunAgentStepOutputSchema,
  RunAgentStepConfigSchema
> = {
  id: RunAgentStepTypeId,
  category: StepCategory.Ai,
  label: i18n.translate('xpack.agentBuilder.runAgentStep.label', {
    defaultMessage: 'Run Agent',
  }),
  description: i18n.translate('xpack.agentBuilder.runAgentStep.description', {
    defaultMessage:
      'Execute an AgentBuilder AI agent to process input and generate responses. Optionally provide a JSON schema to receive structured output.',
  }),
  documentation: {
    details: i18n.translate('xpack.agentBuilder.runAgentStep.documentation.details', {
      defaultMessage:
        'The agentBuilder.runAgent step allows you to invoke an AI agent within your workflow. The agent will process the input message and return a response, optionally using tools and maintaining conversation context. To receive structured output, provide a JSON schema that defines the expected response format.',
    }),
    examples: [
      `## Basic agent invocation
\`\`\`yaml
- name: run_agent
  type: ${RunAgentStepTypeId}
  with:
    message: "Analyze the following data and provide insights"
\`\`\``,

      `## Use a specific agent
\`\`\`yaml
- name: custom_agent
  type: ${RunAgentStepTypeId}
  agent-id: "my-custom-agent"
  with:
    message: "{{ workflow.input.message }}"
\`\`\``,

      `## Use an inference endpoint (mutually exclusive with connector-id)
\`\`\`yaml
- name: run_with_inference
  type: ${RunAgentStepTypeId}
  inference-id: "my-inference-endpoint-id"
  with:
    message: "Summarize the findings."
\`\`\``,

      `## Run on a Model Management feature (mutually exclusive with connector-id / inference-id)
\`\`\`yaml
- name: investigate
  type: ${RunAgentStepTypeId}
  agent-id: "nightshift.investigation"
  connector-id-by-feature: "significant_events_investigation"
  with:
    message: "Investigate the significant events in this stream."
\`\`\`

The feature's configured model and reasoning are used, so \`reasoning-level\` is ignored on this path.`,

      `## Create a conversation and reuse it in a follow-up step
\`\`\`yaml
- name: initial_analysis
  type: ${RunAgentStepTypeId}
  agent-id: "my-custom-agent"
  create-conversation: true
  with:
    message: "Analyze the event and suggest next steps. {{ event | json }}"

- name: followup
  type: ${RunAgentStepTypeId}
  agent-id: "my-custom-agent"
  with:
    conversation_id: "{{ steps.initial_analysis.output.conversation_id }}"
    message: "Continue from the previous analysis and complete any missing steps."
\`\`\``,

      `## Name the writer when the workflow runs as a service account
A workflow running as a service account has no display name, so the chat would show the raw account id. \`author_name\` is recorded as the display name on the user message; it is ignored when an interactive user runs the workflow.
\`\`\`yaml
- name: journal_note
  type: ${RunAgentStepTypeId}
  with:
    conversation_id: "{{ inputs.conversation_id }}"
    author_name: "{{ workflow.name }}"
    message: "Investigation note: {{ event.summary }}"
\`\`\``,

      `## Create a public conversation
\`\`\`yaml
- name: shared_analysis
  type: ${RunAgentStepTypeId}
  agent-id: "my-custom-agent"
  create-conversation: true
  public-conversation: true
  with:
    message: "Analyze the event and share findings with the team. {{ event | json }}"
\`\`\`

Public conversations are visible to other users who can use the underlying agent.
This setting only applies when the step creates a new conversation.`,

      `## Summarize an existing conversation without modifying it
\`\`\`yaml
- name: summarize
  type: ${RunAgentStepTypeId}
  agent-id: "my-summarizer"
  ephemeral: true
  with:
    conversation_id: "{{ event.conversationId }}"
    message: "Summarize this conversation in five bullet points."
\`\`\`

With \`ephemeral: true\`, you can specify a different \`agent-id\` for this run only. Omit it to use
the conversation's own agent. The agent sees the conversation's history, attachments and workspace files,
but nothing from the run is written back: no message, round, metadata or workspace change. The step
output carries the agent's answer and no \`conversation_id\`. Runs can overlap with each other and with
regular executions of the same conversation. \`ephemeral\` cannot be combined with
\`create-conversation\`.`,

      `## Get structured output using a JSON schema
\`\`\`yaml
- name: extract_person_data
  type: ${RunAgentStepTypeId}
  with:
    message: "Extract information about famous scientists from the text"
    schema:
      title: Person Array
      type: array
      items:
        title: Person
        type: object
        properties:
          name:
            type: string
            description: The person's first name
          surname:
            type: string
            description: The person's last name
          field:
            type: string
            description: Their field of study
        required:
          - name
          - surname
\`\`\`

When a schema is provided, the agent's response will be available in \`output.structured_output\` as a typed object, while \`output.message\` will contain a string representation of the structured output.`,

      `## Structured output with simple object schema
\`\`\`yaml
- name: analyze_sentiment
  type: ${RunAgentStepTypeId}
  with:
    message: "Analyze the sentiment of this customer feedback: {{ feedback }}"
    schema:
      type: object
      properties:
        sentiment:
          type: string
          enum: [positive, negative, neutral]
          description: Overall sentiment classification
        confidence:
          type: number
          description: Confidence score between 0 and 1
        key_phrases:
          type: array
          items:
            type: string
          description: Important phrases that influenced the sentiment
      required:
        - sentiment
        - confidence
\`\`\``,

      `## Override agent configuration for this step
\`\`\`yaml
- name: investigate
  type: ${RunAgentStepTypeId}
  agent-id: "my-custom-agent"
  with:
    message: "Investigate the root cause of the issue."
    configuration_overrides:
      instructions: "Focus only on the security implications."
      enable_elastic_capabilities: false
      skill_ids:
        - "security-analysis-skill"
      tools:
        - tool_ids:
            - "get_logs"
            - "search_alerts"
\`\`\``,

      `## Let the agent call write APIs
\`\`\`yaml
- name: rotate_index
  type: ${RunAgentStepTypeId}
  agent-id: "my-custom-agent"
  with:
    message: "Create the new index and point the alias at it."
    approvals:
      auto_approved_apis:
        elasticsearch:
          - indices.create
          - indices.update_aliases
\`\`\`

A write API normally requires the user to confirm the call, which a workflow cannot do.
Listing an API here pre-approves it for this step and for any sub-agents it spawns. The grant adds
to the auto-approved APIs stored in the agent's configuration, which apply to every run of the
agent. Every other write API is still refused, and omitting the field leaves only the
agent's stored defaults.

An entry can also be a namespace wildcard, or \`*\` for every API on that backend. Prefer the
narrowest grant that works. \`indices.*\` includes \`indices.delete\`, and \`*\` lets the agent
perform any write operation the workflow's credentials allow, unattended.

\`\`\`yaml
    approvals:
      auto_approved_apis:
        elasticsearch:
          - indices.*
        kibana:
          - alerting.delete-alerting-rule-id
\`\`\`

Note that some Elasticsearch APIs have no namespace at all (\`bulk\`, \`delete_by_query\`), so no
namespace wildcard reaches them. Grant those by their exact identifier, or with \`*\`.`,

      `## Follow the agent execution live while the step is still running
\`\`\`yaml
- name: investigate
  type: ${RunAgentStepTypeId}
  agent-id: "my-custom-agent"
  with:
    metadata:
      workflow_execution_id: "{{ execution.id }}"
    message: "Investigate the root cause of the issue."
\`\`\`

Tagging the execution with a value the caller already knows (such as the workflow execution id)
lets the caller look up the agent execution's (auto-generated) id via the execution service's
findExecutions, then follow its live event stream — tool calls, reasoning, and custom UI events —
before this step returns.`,
    ],
  },
  inputSchema: InputSchema,
  outputSchema: OutputSchema,
  configSchema: ConfigSchema,
};
