/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import pRetry from 'p-retry';
import type { HttpHandler } from '@kbn/core/public';
import type { ToolingLog } from '@kbn/tooling-log';
import {
  INFERENCE_ENDPOINT_INTERNAL_API_VERSION,
  getSupportedReasoningEffortLevels,
  type ChatCompletionReasoningEffort,
  type InferenceConnector,
  type InferenceEndpointRequestBody,
} from '@kbn/inference-common';
import type { EsClient } from '@kbn/scout';
import { getStatusCode } from './retry_utils';
import { createStackConnectorFixture } from './create_stack_connector_fixture';
import {
  getEndpointReasoningEffort,
  type InferenceEndpointDefinition,
} from './inference_endpoint_definition';
import { isInferenceEndpointDefinition, type EvalConnector } from './eval_connector';
import { inferenceEndpointExists } from './inference_endpoint_api';

/**
 * Inference connectors may return 400 (not 409) when the backing inference endpoint
 * was created by another parallel worker — treat as success and reuse.
 */
function isAlreadyExistsEndpointError(error: unknown): boolean {
  const status = getStatusCode(error);
  if (status === 409) {
    return true;
  }
  if (status !== 400) {
    return false;
  }
  const data = (error as any)?.response?.data ?? (error as any)?.data;
  const message =
    typeof data === 'object' && data !== null && 'message' in data
      ? String((data as { message: unknown }).message)
      : error instanceof Error
        ? error.message
        : '';
  return /already exists/i.test(message);
}

/**
 * Routes to the appropriate provisioning strategy based on the connector definition shape:
 *
 * - `KBN_EVALS_SKIP_CONNECTOR_SETUP` → use predefinedConnector as-is (no-op)
 * - `InferenceEndpointDefinition` with `provider === 'elastic'` (EIS) → wait for the
 *   pre-provisioned endpoint; bind to it without touching the Actions API
 * - the same with a reasoning effort in `taskTypeConfig` → a reasoning effort variant: create
 *   the endpoint if missing and confirm the effort it holds before binding to it
 * - `InferenceEndpointDefinition` with other provider (OpenRouter) → create the inference
 *   endpoint if missing; bind to it without touching the Actions API
 * - everything else → delegate to `createStackConnectorFixture` (generic Actions API path)
 */
export async function createConnectorFixture({
  predefinedConnector,
  fetch,
  esClient,
  log,
  use,
}: {
  predefinedConnector: EvalConnector;
  fetch: HttpHandler;
  esClient: EsClient;
  log: ToolingLog;
  use: (connector: EvalConnector) => Promise<void>;
}) {
  async function waitForInferenceEndpoint(
    inferenceId: string,
    connectorDisplayId: string
  ): Promise<void> {
    const retries = process.env.KBN_EVALS_AWAIT_CCM_CONNECTORS ? 3 : 0;

    await pRetry(
      async () => {
        let exists: boolean;
        try {
          exists = await inferenceEndpointExists({ fetch, inferenceId });
        } catch (error) {
          const status = getStatusCode(error);
          if (status === 400 || status === 401 || status === 403) {
            throw new pRetry.AbortError(error instanceof Error ? error : new Error(String(error)));
          }
          throw error;
        }
        if (!exists) {
          throw new Error(`Inference endpoint [${inferenceId}] does not exist`);
        }
      },
      { retries, minTimeout: 3000, factor: 1 }
    ).catch((error) => {
      throw new Error(
        `Inference endpoint [${inferenceId}] for EIS connector [${connectorDisplayId}] is not available. ` +
          `Original error: ${error instanceof Error ? error.message : String(error)}`
      );
    });
  }

  async function createInferenceEndpointIfMissing(
    inferenceId: string,
    body: InferenceEndpointRequestBody
  ) {
    if (await inferenceEndpointExists({ fetch, inferenceId })) {
      return;
    }
    log.info(`Creating inference endpoint ${inferenceId}`);
    try {
      await fetch({
        path: '/internal/_inference/_add',
        method: 'POST',
        headers: { 'elastic-api-version': INFERENCE_ENDPOINT_INTERNAL_API_VERSION },
        body: JSON.stringify(body),
      });
    } catch (error) {
      if (isAlreadyExistsEndpointError(error)) {
        log.info(`Inference endpoint already exists, reusing: ${inferenceId}`);
      } else {
        throw error;
      }
    }
  }

  const toEndpointRequestBody = (
    endpoint: InferenceEndpointDefinition
  ): InferenceEndpointRequestBody => ({
    config: {
      inferenceId: endpoint.inferenceId,
      provider: endpoint.provider,
      taskType: endpoint.taskType,
      providerConfig: endpoint.providerConfig ?? {},
      ...(endpoint.taskTypeConfig ? { taskTypeConfig: endpoint.taskTypeConfig } : {}),
      ...(endpoint.headers ? { headers: endpoint.headers } : {}),
    },
    secrets: { providerSecrets: endpoint.secrets?.providerSecrets ?? {} },
  });

  /**
   * Waits for EIS to serve the endpoint's model, then fails when EIS advertises the reasoning
   * effort levels that model supports and the requested one is not among them.
   */
  async function assertReasoningEffortSupported(
    endpoint: InferenceEndpointDefinition,
    reasoningEffort: ChatCompletionReasoningEffort
  ): Promise<void> {
    const modelId = endpoint.providerConfig?.model_id;
    if (typeof modelId !== 'string' || modelId.length === 0) {
      throw new Error(
        `Reasoning effort variant [${endpoint.id}] is missing "providerConfig.model_id"`
      );
    }
    const retries = process.env.KBN_EVALS_AWAIT_CCM_CONNECTORS ? 3 : 0;

    const modelConnectors = await pRetry(
      async () => {
        const { connectors } = await fetch<{ connectors: InferenceConnector[] }>({
          path: '/internal/inference/connectors',
          method: 'GET',
        });
        const matches = connectors.filter(
          ({ isEis, config }) => isEis && config?.providerConfig?.model_id === modelId
        );
        if (matches.length === 0) {
          throw new Error(
            `EIS serves no model [${modelId}] for reasoning effort variant [${endpoint.id}]`
          );
        }
        return matches;
      },
      { retries, minTimeout: 3000, factor: 1 }
    );

    const supportedLevels = modelConnectors
      .map(getSupportedReasoningEffortLevels)
      .find((levels) => levels !== undefined);
    if (supportedLevels && !supportedLevels.includes(reasoningEffort)) {
      throw new Error(
        `Reasoning effort "${reasoningEffort}" of variant [${endpoint.id}] is not supported by ` +
          `model [${modelId}]. Supported levels: ${supportedLevels.join(', ')}`
      );
    }
  }

  /**
   * A reasoning effort variant is its own endpoint for an EIS model, so unlike the model's
   * pre-provisioned endpoint it is created here. The endpoint is read back from Elasticsearch,
   * whether it was created now or reused, so a run never reports an effort the endpoint does not
   * hold.
   */
  async function provisionReasoningEffortVariant(
    endpoint: InferenceEndpointDefinition,
    reasoningEffort: ChatCompletionReasoningEffort
  ): Promise<void> {
    const { inferenceId } = endpoint;
    await assertReasoningEffortSupported(endpoint, reasoningEffort);
    await createInferenceEndpointIfMissing(inferenceId, toEndpointRequestBody(endpoint));

    const { endpoints } = await esClient.inference.get({ inference_id: inferenceId });
    const storedEffort = getEndpointReasoningEffort({
      taskTypeConfig: endpoints[0]?.task_settings,
    });
    if (storedEffort !== reasoningEffort) {
      throw new Error(
        `Inference endpoint [${inferenceId}] holds reasoning effort "${storedEffort ?? 'unset'}", ` +
          `not the "${reasoningEffort}" its definition [${endpoint.id}] asks for`
      );
    }
  }

  // Eval clients address an inference endpoint by its inference ID, so that becomes the `id`
  // downstream consumers read as `connectorId`.
  function bindToEndpoint(endpoint: InferenceEndpointDefinition) {
    return use({ ...endpoint, id: endpoint.inferenceId });
  }

  if (process.env.KBN_EVALS_SKIP_CONNECTOR_SETUP) {
    const displayId = isInferenceEndpointDefinition(predefinedConnector)
      ? predefinedConnector.inferenceId
      : predefinedConnector.id;
    log.info(
      `Skipping connector setup/teardown for: ${displayId} (KBN_EVALS_SKIP_CONNECTOR_SETUP is set)`
    );
    if (isInferenceEndpointDefinition(predefinedConnector)) {
      await bindToEndpoint(predefinedConnector);
    } else {
      await use(predefinedConnector);
    }
    return;
  }

  // InferenceEndpointDefinition: reference an ES inference endpoint directly.
  // We bind to the endpoint without creating a stack connector wrapper.
  if (isInferenceEndpointDefinition(predefinedConnector)) {
    const endpoint = predefinedConnector;
    const inferenceId = endpoint.inferenceId;

    if (endpoint.provider === 'elastic') {
      const reasoningEffort = getEndpointReasoningEffort(endpoint);
      if (reasoningEffort) {
        await provisionReasoningEffortVariant(endpoint, reasoningEffort);
      } else {
        // A model's own EIS endpoint is pre-provisioned by EIS/CCM setup and is never created here.
        await waitForInferenceEndpoint(inferenceId, endpoint.id);
      }
      log.info(`Binding EIS connector ${endpoint.id} to inference endpoint ${inferenceId}`);
      await bindToEndpoint(endpoint);
      return;
    }

    // Non-EIS (e.g. OpenRouter): create the inference endpoint when missing.
    await createInferenceEndpointIfMissing(inferenceId, toEndpointRequestBody(endpoint));

    log.info(`Binding connector ${endpoint.id} to inference endpoint ${inferenceId}`);
    await bindToEndpoint(endpoint);
    return;
  }

  // Non-LLM connectors (e.g. `.email`, `.slack`, `.gen-ai`) go through the generic Actions API.
  await createStackConnectorFixture({ predefinedConnector, fetch, log, use });
}
