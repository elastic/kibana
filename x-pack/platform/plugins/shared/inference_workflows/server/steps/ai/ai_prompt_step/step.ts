/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Validator } from '@cfworker/json-schema';
import { OutputParserException } from '@langchain/core/output_parsers';
import { isSpanContextValid, trace } from '@opentelemetry/api';
import { ByteSizeValue } from '@kbn/config-schema';
import type { CoreSetup, KibanaRequest } from '@kbn/core/server';
import type { ConnectorTelemetryMetadata } from '@kbn/inference-common';
import {
  isTemplateRequiredConnector,
  MessageRole,
  parseTemplateJson,
  validateReasoningEffort,
} from '@kbn/inference-common';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import {
  normalizeConnectorFeatureIds,
  resolveFeatureIdFromFeatures,
  type SearchInferenceEndpointsPluginStart,
} from '@kbn/search-inference-endpoints/server';
import { ExecutionError } from '@kbn/workflows/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import {
  AGGREGATE_BY_REQUIRES_PLUGIN_ID_MESSAGE,
  AiPromptStepCommonDefinition,
  normalizeOptionalConnectorParam,
} from '../../../../common/steps/ai';
import type { InferenceWorkflowsStartDeps } from '../../../types';
import { AI_PROMPT_FEATURE_ID } from '../ai_feature_ids';
import { resolveConnectorId } from '../utils/resolve_connector_id';
import {
  addUsage,
  buildReaskMessages,
  describeMissingStructuredResponse,
  describeParserFailure,
  getParserFailureReply,
  STRUCTURED_OUTPUT_TOOL_NAME,
  STRUCTURED_REASK_RETRIES,
  type UsageMetadata,
} from './structured_reask';

interface MessageWithUsage {
  response_metadata?: Record<string, unknown>;
  usage_metadata?: UsageMetadata;
}

type StructuredOutputRaw = MessageWithUsage & {
  content?: unknown;
  tool_calls?: Array<{ name: string }>;
};

/**
 * The model's response metadata plus the token usage and connector under `usage`, the shape the
 * workflow engine reads (`output.metadata.usage`). The inference chat model reports tokens on the
 * message's `usage_metadata`, not in `response_metadata`, so without this the step's usage is lost.
 */
const buildMetadata = (
  { response_metadata: responseMetadata = {}, usage_metadata: usage }: MessageWithUsage,
  connectorId: string
): Record<string, unknown> => {
  if (!usage) return responseMetadata;
  const cachedTokens = usage.input_token_details?.cache_read;
  return {
    ...responseMetadata,
    usage: {
      inputTokens: usage.input_tokens,
      outputTokens: usage.output_tokens,
      ...(cachedTokens !== undefined ? { cachedTokens } : {}),
      connectorId,
    },
  };
};

/**
 * Root keywords the inference LangChain adapter keeps on a plain JSON Schema tool definition
 * (`resolveToolSchema`), plus annotations that constrain nothing. Any other root keyword
 * (`anyOf`, `patternProperties`, ...) would be dropped from both the prompt and the tool-call
 * validation, so a schema that has one is wrapped and the keyword is kept under `response`.
 */
const UNWRAPPED_ROOT_KEYWORDS = new Set([
  'type',
  'properties',
  'required',
  'additionalProperties',
  '$defs',
  'definitions',
  '$schema',
  '$id',
  '$comment',
  'title',
  'description',
]);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Only a schema with `type: 'object'` and a `properties` object at its root can be sent unwrapped:
 * OpenAI rejects top-level tool parameters with `type: 'object'` and no `properties` (such as a
 * typed map with only `additionalProperties`), and schemas that describe an object without
 * `type: 'object'` (only `properties`, or `type: ['object', 'null']`) need the wrapper too.
 */
const canSendUnwrapped = (schema: unknown): schema is Record<string, unknown> =>
  isPlainObject(schema) &&
  schema.type === 'object' &&
  isPlainObject(schema.properties) &&
  Object.keys(schema).every((keyword) => UNWRAPPED_ROOT_KEYWORDS.has(keyword));

/**
 * Parses a `max-step-size` value (e.g. `"10mb"` or a raw byte count) into bytes, the same way the
 * ai.agent step does. Returns `undefined` for empty or malformed values so the limit is not changed.
 */
export const parseMaxStepSize = (value: string | undefined): number | undefined => {
  const trimmed = value?.trim();
  if (!trimmed) {
    return undefined;
  }
  try {
    return ByteSizeValue.parse(trimmed).getValueInBytes();
  } catch {
    return undefined;
  }
};

const MAX_TEMPLATE_SCHEMA_ERRORS = 5;

const decodePointerSegment = (segment: string): string =>
  segment.replace(/~1/g, '/').replace(/~0/g, '~');

/**
 * Trims a validator keyword location to the prefix that exists in the schema. The validator can
 * put reply keys into locations (an `additionalProperties: false` failure is reported at
 * `#/<key>`), and these messages reach logs and failure telemetry.
 */
const toSchemaLocation = (schema: object, keywordLocation: string): string => {
  const kept = ['#'];
  let node: unknown = schema;
  for (const segment of keywordLocation.replace(/^#\/?/, '').split('/')) {
    const key = decodePointerSegment(segment);
    if (typeof node !== 'object' || node === null || !Object.hasOwn(node, key)) {
      break;
    }
    node = (node as Record<string, unknown>)[key];
    kept.push(segment);
  }
  return kept.join('/');
};

/**
 * Parses a template reply and checks it against the step's schema, as the messages path does
 * through the structured-output tool. Errors name schema locations and keywords only, never reply
 * text or reply keys; `required` messages name only properties listed in the schema.
 */
export const parseTemplateReply = (content: string, schema: unknown): unknown => {
  let value: unknown;
  try {
    value = parseTemplateJson(content);
  } catch {
    throw new ExecutionError({
      type: 'InvalidModelResponse',
      message: `The template reply is not JSON (${content.length} characters).`,
    });
  }
  if (!isPlainObject(schema)) {
    return value;
  }
  const { valid, errors } = new Validator(schema, '2020-12', false).validate(value);
  if (!valid) {
    const details = new Set(
      errors
        .filter(({ keyword }) => keyword !== 'false')
        .map(({ keyword, keywordLocation, error }) => {
          const location = toSchemaLocation(schema, keywordLocation);
          return `${location}: ${keyword === 'required' ? error : keyword}`;
        })
    );
    const summary = [...details].slice(0, MAX_TEMPLATE_SCHEMA_ERRORS).join('; ');
    throw new ExecutionError({
      type: 'InvalidModelResponse',
      message: summary
        ? `The template reply does not match the schema. ${summary}`
        : 'The template reply does not match the schema.',
    });
  }
  return value;
};

/**
 * When the connector requires an EIS template, call chat completion directly.
 * Returns undefined so the caller keeps the messages path. A reply that does not match the schema
 * comes back as `error`, with the call's usage, so the engine still records what was billed.
 */
const completePromptWithTemplate = async ({
  inference,
  request,
  connectorId,
  templateId,
  templateVersion,
  templateVariables,
  schema,
  abortSignal,
  telemetryMetadata,
}: {
  inference: InferenceServerStart | undefined;
  request: KibanaRequest;
  connectorId: string;
  templateId: string | undefined;
  templateVersion: number | undefined;
  templateVariables: Record<string, unknown>;
  schema: unknown;
  abortSignal?: AbortSignal;
  telemetryMetadata?: ConnectorTelemetryMetadata;
}): Promise<
  { content: unknown; metadata: Record<string, unknown>; error?: ExecutionError } | undefined
> => {
  if (!inference?.getClient) {
    if (templateId) {
      throw new Error('Inference is not available, so the prompt template cannot be sent');
    }
    return undefined;
  }

  // A messages call does not need the connector list. A template-only connector
  // with no template fields fails at the gateway.
  if (!templateId) {
    return undefined;
  }

  const client = inference.getClient({ request });
  let templateRequired = false;
  try {
    const connector = await client.getConnectorById(connectorId);
    templateRequired = isTemplateRequiredConnector(connector);
  } catch (error) {
    if (templateId) {
      throw error;
    }
    return undefined;
  }

  if (!templateRequired) {
    return undefined;
  }

  if (templateVersion == null) {
    throw new Error(
      `Connector "${connectorId}" requires a prompt template and cannot be called with messages`
    );
  }

  const response = await client.chatComplete({
    connectorId,
    stream: false,
    messages: [{ role: MessageRole.User, content: '' }],
    template: { id: templateId, version: templateVersion, variables: templateVariables },
    abortSignal,
    ...(telemetryMetadata ? { metadata: { connectorTelemetry: telemetryMetadata } } : {}),
  });

  const metadata = {
    usage: {
      inputTokens: response.tokens?.prompt ?? 0,
      outputTokens: response.tokens?.completion ?? 0,
      ...(response.tokens?.cached !== undefined ? { cachedTokens: response.tokens.cached } : {}),
      connectorId,
    },
  };
  if (!schema) {
    return { content: response.content, metadata };
  }
  try {
    return { content: parseTemplateReply(response.content ?? '', schema), metadata };
  } catch (error) {
    if (!(error instanceof ExecutionError)) throw error;
    return { content: null, metadata, error };
  }
};

/**
 * The connector of the endpoint configured for a feature that `resolveFeatureIdFromFeatures`
 * picked. The same `onlyReturnConfigured` lookup selected the feature, so the step keeps running
 * on that endpoint (a recommended one when no override is saved) rather than on the inference
 * plugin's standard resolution, which puts a global default connector first.
 */
const resolveConfiguredFeatureConnectorId = async (
  featureId: string,
  request: KibanaRequest,
  searchInferenceEndpoints: SearchInferenceEndpointsPluginStart
): Promise<string> => {
  const { endpoints } = await searchInferenceEndpoints.endpoints.getForFeature(featureId, request, {
    onlyReturnConfigured: true,
  });
  const connectorId = endpoints[0]?.connectorId;
  if (!connectorId) {
    throw new Error(`No endpoint is configured for feature "${featureId}".`);
  }
  return connectorId;
};

export const aiPromptStepDefinition = (coreSetup: CoreSetup<InferenceWorkflowsStartDeps>) =>
  createServerStepDefinition({
    ...AiPromptStepCommonDefinition,
    handler: async (context) => {
      const [, { inference, searchInferenceEndpoints }] = await coreSetup.getStartServices();

      const featureIds = normalizeConnectorFeatureIds(context.config['connector-id-by-feature']);
      const connectorId = normalizeOptionalConnectorParam(context.config['connector-id']);
      const pluginId = normalizeOptionalConnectorParam(context.config['plugin-id']);
      const aggregateBy = normalizeOptionalConnectorParam(context.config['aggregate-by']);
      // Workflows only validate the config schema's shape, which drops its refinements.
      if (aggregateBy && !pluginId) {
        throw new Error(AGGREGATE_BY_REQUIRES_PLUGIN_ID_MESSAGE);
      }
      const request = context.contextManager.getFakeRequest();

      const featureIdFromFeatures = await resolveFeatureIdFromFeatures({
        featureIds,
        request,
        searchInferenceEndpoints,
        hasExplicitConnector: connectorId !== undefined,
        conflictMessage:
          'Cannot specify both connector-id and connector-id-by-feature on an ai.prompt step.',
      });
      const resolvedConnectorId = featureIdFromFeatures
        ? await resolveConfiguredFeatureConnectorId(
            featureIdFromFeatures,
            request,
            searchInferenceEndpoints
          )
        : await resolveConnectorId(connectorId, inference, request, {
            featureId: AI_PROMPT_FEATURE_ID,
            searchInferenceEndpoints,
          });

      const reasoningLevel = context.config['reasoning-level'];
      const maxContentLength = parseMaxStepSize(context.config['max-step-size']);
      // Sent only with a plugin-id, so a step without one makes exactly the same call as before.
      let telemetryMetadata: ConnectorTelemetryMetadata | undefined;
      if (pluginId) {
        const { execution, workflow } = context.contextManager.getContext();
        const productSolution = normalizeOptionalConnectorParam(context.config['product-solution']);
        const productFeature = normalizeOptionalConnectorParam(context.config['product-feature']);
        // Without tracing enabled the active span is a no-op whose trace id is all zeros.
        const spanContext = trace.getActiveSpan()?.spanContext();
        const traceId =
          spanContext && isSpanContextValid(spanContext) ? spanContext.traceId : undefined;
        telemetryMetadata = {
          pluginId,
          ...(aggregateBy ? { aggregateBy } : {}),
          ...(productSolution ? { productSolution } : {}),
          ...(productFeature ? { productFeature } : {}),
          interactionId: execution.id,
          spaceId: workflow.spaceId,
          ...(traceId ? { traceId } : {}),
        };
      }
      const templateResult = await completePromptWithTemplate({
        inference,
        request,
        connectorId: resolvedConnectorId,
        templateId: normalizeOptionalConnectorParam(context.input.template_id),
        templateVersion: context.input.template_version,
        templateVariables: context.input.template_variables ?? {},
        schema: context.input.schema,
        abortSignal: context.abortSignal,
        telemetryMetadata,
      });
      if (templateResult) {
        const { error, ...output } = templateResult;
        return error ? { output, error } : { output };
      }

      const chatModel = await inference.getChatModel({
        connectorId: resolvedConnectorId,
        request: context.contextManager.getFakeRequest(),
        chatModelOptions: {
          temperature: context.input.temperature,
          maxRetries: 0,
          ...(reasoningLevel !== undefined ? { reasoning: { effort: reasoningLevel } } : {}),
          ...(maxContentLength !== undefined ? { maxContentLength } : {}),
          ...(telemetryMetadata ? { telemetryMetadata } : {}),
        },
      });

      if (reasoningLevel !== undefined) {
        validateReasoningEffort(chatModel.getConnector(), reasoningLevel);
      }

      const modelInput = [
        ...(context.input.systemPrompt
          ? [{ role: 'system', content: context.input.systemPrompt }]
          : []),
        {
          role: 'user',
          content: context.input.prompt,
        },
      ];

      if (context.input.schema) {
        const { schema } = context.input;
        // withStructuredOutput needs an object schema, so other schemas (an array, for example) are
        // wrapped in `response` and unwrapped below. Object schemas are sent as is: models often
        // drop an optional wrapper around an object and return its fields at the top level.
        const wrapped = !canSendUnwrapped(schema);
        const runnable = chatModel.withStructuredOutput(
          wrapped
            ? { type: 'object', properties: { response: schema }, required: ['response'] }
            : schema,
          {
            name: STRUCTURED_OUTPUT_TOOL_NAME,
            includeRaw: true,
            method: 'jsonMode',
          }
        );

        let messages = modelInput;
        const failures: string[] = [];
        // Token usage of failed attempts. An attempt whose usage is unknown (a thrown
        // OutputParserException, or a reply without usage_metadata) is counted instead, so the
        // metadata shows that `usage` leaves out a billed attempt.
        let failedUsage: UsageMetadata | undefined;
        let attemptsWithoutUsage = 0;
        // A failed step's partial output is where the engine reads usage, so billed attempts
        // are returned with the error rather than lost to a throw.
        const failWithUsage = (error: Error) => {
          const metadata = buildMetadata({ usage_metadata: failedUsage }, resolvedConnectorId);
          return {
            output: {
              content: null,
              metadata: attemptsWithoutUsage
                ? { ...metadata, structuredAttemptsWithoutUsage: attemptsWithoutUsage }
                : metadata,
            },
            error,
          };
        };
        for (let attempt = 0; attempt <= STRUCTURED_REASK_RETRIES; attempt++) {
          let previousReply: string;
          let reason: string;
          try {
            const {
              parsed,
              raw,
            }: { parsed: Record<string, unknown> | null; raw: StructuredOutputRaw } =
              await runnable.invoke(messages, { signal: context.abortSignal });
            const { usage_metadata: rawUsage } = raw;
            if (parsed) {
              if (failures.length && !rawUsage) attemptsWithoutUsage++;
              const usage = addUsage(failedUsage, rawUsage);
              const metadata = buildMetadata(
                { response_metadata: raw.response_metadata, usage_metadata: usage },
                resolvedConnectorId
              );
              return {
                output: {
                  content: wrapped ? parsed.response : parsed,
                  metadata: attemptsWithoutUsage
                    ? { ...metadata, structuredAttemptsWithoutUsage: attemptsWithoutUsage }
                    : metadata,
                },
              };
            }
            // With includeRaw, a reply without the structured-output tool call parses to null
            // instead of throwing.
            if (rawUsage) {
              failedUsage = addUsage(failedUsage, rawUsage);
            } else {
              attemptsWithoutUsage++;
            }
            reason = describeMissingStructuredResponse(raw);
            previousReply = typeof raw.content === 'string' ? raw.content : '';
          } catch (error) {
            if (!(error instanceof OutputParserException) || context.abortSignal?.aborted) {
              if (!failures.length || !(error instanceof Error)) throw error;
              return failWithUsage(error);
            }
            attemptsWithoutUsage++;
            reason = describeParserFailure(error);
            previousReply = getParserFailureReply(error);
          }
          failures.push(reason);
          if (attempt < STRUCTURED_REASK_RETRIES) {
            context.logger.debug(`ai.prompt structured reply unusable, re-asking: ${reason}`);
            messages = [...modelInput, ...buildReaskMessages(previousReply, reason)];
          }
        }
        return failWithUsage(
          new ExecutionError({
            type: 'InvalidModelResponse',
            message: [
              `The model gave no usable structured response after ${failures.length} attempts.`,
              ...failures.map((failure, i) => `Attempt ${i + 1}: ${failure.trim()}`),
            ].join('\n'),
          })
        );
      }

      const invocationResult = await chatModel.invoke(modelInput, {
        signal: context.abortSignal,
      });

      return {
        output: {
          content: invocationResult.content,
          metadata: buildMetadata(invocationResult, resolvedConnectorId),
        },
      };
    },
  });
