/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isAIMessage } from '@langchain/core/messages';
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
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import {
  AGGREGATE_BY_REQUIRES_PLUGIN_ID_MESSAGE,
  AiPromptStepCommonDefinition,
  normalizeOptionalConnectorParam,
} from '../../../../common/steps/ai';
import type { InferenceWorkflowsStartDeps } from '../../../types';
import { AI_PROMPT_FEATURE_ID } from '../ai_feature_ids';
import { resolveConnectorId } from '../utils/resolve_connector_id';

interface UsageMetadata {
  input_tokens: number;
  output_tokens: number;
  total_tokens?: number;
  input_token_details?: { cache_read?: number };
}

interface MessageWithUsage {
  response_metadata?: Record<string, unknown>;
  usage_metadata?: UsageMetadata;
}

const sumOptional = (a?: number, b?: number): number | undefined =>
  a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0);

/** Adds two usage records; a missing side is ignored. */
const addUsage = (a?: UsageMetadata, b?: UsageMetadata): UsageMetadata | undefined => {
  if (!a || !b) return a ?? b;
  const total = sumOptional(
    a.total_tokens ?? a.input_tokens + a.output_tokens,
    b.total_tokens ?? b.input_tokens + b.output_tokens
  );
  const cached = sumOptional(a.input_token_details?.cache_read, b.input_token_details?.cache_read);
  return {
    ...b,
    input_tokens: a.input_tokens + b.input_tokens,
    output_tokens: a.output_tokens + b.output_tokens,
    ...(total !== undefined ? { total_tokens: total } : {}),
    ...(cached !== undefined
      ? { input_token_details: { ...b.input_token_details, cache_read: cached } }
      : {}),
  };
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
 * Explains why a structured-output reply has no parsed response: which tools the model called and
 * how long its text reply was. The text itself is left out: this message is logged and stored with
 * the failed step, and the model may echo alert or user data.
 */
export const describeMissingStructuredResponse = (raw: {
  content?: unknown;
  tool_calls?: Array<{ name: string }>;
}): string => {
  const toolNames = (raw.tool_calls ?? []).map(({ name }) => name);
  const text = typeof raw.content === 'string' ? raw.content.trim() : '';
  const calls = toolNames.length
    ? `it called ${toolNames.join(', ')} instead of extract_structured_response`
    : 'it called no tool';
  const reply = text ? `; it replied with ${text.length} characters of text` : '';
  return `The model returned no structured response: ${calls}${reply}`;
};

/** An OutputParserException message with any embedded model output replaced by its length. */
const describeParserFailure = (error: OutputParserException): string => {
  const { message, llmOutput } = error;
  if (!llmOutput || !message.includes(llmOutput)) return message;
  return message.split(llmOutput).join(`<${llmOutput.length} characters of model output>`);
};

/** Re-asks after an unusable structured reply. EIS cannot force the tool call, so it is retried. */
const STRUCTURED_REASK_RETRIES = 1;
const STRUCTURED_REASK_MAX_REPLY_LENGTH = 20000;
const STRUCTURED_REASK_MAX_ERROR_LENGTH = 1000;

const truncate = (value: string, max: number): string =>
  value.length > max ? `${value.slice(0, max)}…` : value;

const buildReaskMessages = (
  previousReply: string,
  reason: string
): Array<{ role: string; content: string }> => [
  {
    role: 'assistant',
    content: truncate(previousReply, STRUCTURED_REASK_MAX_REPLY_LENGTH) || '(empty reply)',
  },
  {
    role: 'user',
    content:
      `Your previous reply could not be used: ${truncate(reason, STRUCTURED_REASK_MAX_ERROR_LENGTH)}\n` +
      'Call extract_structured_response exactly once, with arguments that match its schema. ' +
      'Do not answer in plain text.',
  },
];

/** The model's raw tool-call arguments from an OutputParserException, else its llmOutput. */
const getParserFailureReply = (error: OutputParserException): string => {
  if (!error.llmOutput) return '';
  try {
    const toolCalls = JSON.parse(error.llmOutput);
    if (Array.isArray(toolCalls)) {
      // A serialized tool-call list: the arguments of the first call, or nothing when it is empty.
      const args = toolCalls[0]?.function?.arguments;
      if (typeof args === 'string') return args;
      if (toolCalls.length === 0) return '';
    }
  } catch {
    // llmOutput is not JSON; use it as is
  }
  return error.llmOutput;
};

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

/**
 * When the connector requires an EIS template, call chat completion directly.
 * Returns undefined so the caller keeps the messages path.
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
}): Promise<{ content: unknown; metadata: Record<string, unknown> } | undefined> => {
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

  const promptTokens = response.tokens?.prompt ?? 0;
  const completionTokens = response.tokens?.completion ?? 0;
  const content = schema ? parseTemplateJson(response.content) : response.content;

  return {
    content,
    metadata: {
      usage: {
        inputTokens: promptTokens,
        outputTokens: completionTokens,
        ...(response.tokens?.cached !== undefined ? { cachedTokens: response.tokens.cached } : {}),
        connectorId,
      },
    },
  };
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
        return { output: templateResult };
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
        const runnable = chatModel.withStructuredOutput(
          {
            type: 'object',
            properties: {
              // withStructuredOutput fails if outputSchema is not an object.
              // for example, if the user expects an array, we wrap it into an object here
              // and then unwrap it below
              response: context.input.schema,
            },
          },
          {
            name: 'extract_structured_response',
            includeRaw: true,
            method: 'jsonMode',
          }
        );

        let messages: Array<{ role: string; content: string }> = modelInput;
        let invocationResult: Awaited<ReturnType<typeof runnable.invoke>> | undefined;
        const failures: string[] = [];
        // Token usage of failed attempts. An attempt whose usage is unknown (a thrown
        // OutputParserException, or any reply after a re-ask without usage_metadata) is counted
        // instead, so the metadata shows that `usage` leaves out a billed attempt.
        let failedUsage: UsageMetadata | undefined;
        let attemptsWithoutUsage = 0;
        const withFailedUsage = <T extends MessageWithUsage>(raw: T): T => {
          const merged = failedUsage
            ? { ...raw, usage_metadata: addUsage(failedUsage, raw.usage_metadata) }
            : raw;
          // After a re-ask, a successful reply without usage is also left out of `usage`.
          if (failures.length && !raw.usage_metadata) attemptsWithoutUsage++;
          if (!attemptsWithoutUsage) return merged;
          return {
            ...merged,
            response_metadata: {
              ...merged.response_metadata,
              structuredAttemptsWithoutUsage: attemptsWithoutUsage,
            },
          };
        };
        for (let attempt = 0; attempt <= STRUCTURED_REASK_RETRIES; attempt++) {
          let previousReply: string;
          let reason: string;
          try {
            const result = await runnable.invoke(messages, { signal: context.abortSignal });
            // With includeRaw, a reply without the extract_structured_response tool call parses to
            // null instead of throwing.
            if (result.parsed) {
              invocationResult = result;
              break;
            }
            const rawUsage = isAIMessage(result.raw) ? result.raw.usage_metadata : undefined;
            if (rawUsage) {
              failedUsage = addUsage(failedUsage, rawUsage);
            } else {
              attemptsWithoutUsage++;
            }
            reason = describeMissingStructuredResponse(result.raw);
            previousReply = typeof result.raw.content === 'string' ? result.raw.content : '';
          } catch (error) {
            if (!(error instanceof OutputParserException) || context.abortSignal?.aborted) {
              throw error;
            }
            attemptsWithoutUsage++;
            reason = describeParserFailure(error);
            previousReply = getParserFailureReply(error);
          }
          failures.push(reason);
          if (attempt === STRUCTURED_REASK_RETRIES) {
            throw new Error(
              failures.length > 1
                ? `The model gave no usable structured response after ${failures.length} attempts. Attempt 1: ${failures[0]}. Attempt ${failures.length}: ${reason}`
                : reason
            );
          }
          context.logger.debug(`ai.prompt structured reply unusable, re-asking: ${reason}`);
          messages = [...modelInput, ...buildReaskMessages(previousReply, reason)];
        }
        // Unreachable: the loop breaks with a parsed result or throws. Narrows the type only.
        if (!invocationResult?.parsed) {
          throw new Error(failures.join('; '));
        }
        return {
          // We modify the output to match the expected schema
          // For now, structured output flow does not output response_metadata,
          // so we only return the content here, but looking ahead we might have response_metadata returned,
          // so we keep the same output structure with potential response_metadata addition in the future.
          output: {
            content: invocationResult.parsed.response,
            metadata: buildMetadata(withFailedUsage(invocationResult.raw), resolvedConnectorId),
          },
        };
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
