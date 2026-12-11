/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  PluginStartContract as ActionsPluginStart,
  PluginSetupContract as ActionsPluginSetup,
  ActionsClient,
} from '@kbn/actions-plugin/server';
import type { KibanaRequest } from '@kbn/core-http-server';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { PublicMethodsOf } from '@kbn/utility-types';

/**
 * Narrow interface for the actions plugin dependency used internally by the
 * inference plugin. Only the `getActionsClientWithRequest` method is needed,
 * so consumers don't have to depend on the full {@link ActionsPluginStart}.
 */
export interface ActionsClientProvider {
  getActionsClientWithRequest(request: KibanaRequest): Promise<PublicMethodsOf<ActionsClient>>;
}
import type {
  BoundInferenceClient,
  BoundOptions,
  ChatCompleteOptions,
  DecideAPI,
  FeatureChatCompleteAPI,
  InferenceClient,
  InferenceConnector,
} from '@kbn/inference-common';
import type { InferenceChatModel, InferenceChatModelBaseParams } from '@kbn/inference-langchain';
import type { InferenceCallbacks } from '@kbn/inference-common/src/chat_complete';
import type {
  AnonymizationPluginStart,
  AnonymizationPluginSetup,
} from '@kbn/anonymization-plugin/server';
import type { AiAnonymizationSettingsPluginSetup } from '@kbn/ai-anonymization-settings-plugin/server';
import type { NotificationCenterPluginSetup } from '@kbn/notification-center-plugin/server';
import type {
  ModelLifecycleNotificationInput,
  ModelLifecycleNotificationResult,
} from './notifications/model_lifecycle';
import type { GetConnectorListFilter } from './util/get_connector_list';
import type { InferenceEndpoint } from './util/get_inference_endpoints';

/* eslint-disable @typescript-eslint/no-empty-interface*/

export interface InferenceSetupDependencies {
  actions: ActionsPluginSetup;
  anonymization?: AnonymizationPluginSetup;
  aiAnonymizationSettings?: AiAnonymizationSettingsPluginSetup;
  /** Absent when Notification Center is disabled. Lifecycle announcements are then skipped. */
  notificationCenter?: NotificationCenterPluginSetup;
}

export interface InferenceStartDependencies {
  actions: ActionsPluginStart;
  anonymization?: AnonymizationPluginStart;
}

/**
 * Resolves the options to call a feature's top endpoint with, scoped to the given request.
 */
export type FeatureEndpointResolver = (
  featureId: string,
  request: KibanaRequest
) => Promise<Pick<ChatCompleteOptions, 'connectorId' | 'reasoning'> | undefined>;

/**
 * A {@link FeatureEndpointResolver} already scoped to a request.
 */
export type ScopedFeatureEndpointResolver = (
  featureId: string
) => ReturnType<FeatureEndpointResolver>;

/**
 * The model to call: either a connector directly, or a feature whose top endpoint is resolved
 * through the registered {@link FeatureEndpointResolver}. The two are mutually exclusive.
 */
export type InferenceModelTarget =
  | { connectorId: string; featureId?: never }
  | { featureId: string; connectorId?: never };

/**
 * An {@link InferenceClient} whose `chatComplete` also accepts a `featureId` instead of a `connectorId`,
 * and that can ask decision models with `decide`.
 */
export type InferenceServerClient = InferenceClient & {
  chatComplete: FeatureChatCompleteAPI;
  /**
   * Asks a decision model bounded questions about an input.
   * @experimental The Elasticsearch `decision` inference task it calls is experimental.
   */
  decide: DecideAPI;
};

/**
 * Setup contract of the inference plugin.
 */
export interface InferenceServerSetup {
  /**
   * Registers the resolver used by `chatComplete({ featureId })`. Only one resolver can be registered.
   */
  registerFeatureEndpointResolver: (resolver: FeatureEndpointResolver) => void;
}

/**
 * Options to create an inference client using the {@link InferenceServerStart.getClient} API.
 */
export interface InferenceUnboundClientCreateOptions {
  /**
   * The request to scope the client to.
   */
  request: KibanaRequest;
  /**
   * Callbacks to be used by the client to report lifecycle events.
   */
  callbacks?: InferenceCallbacks;
}

/**
 * Parameters a server-side client can be bound to: the {@link BoundOptions} with the model
 * given either as a `connectorId` or as a `featureId` (see {@link InferenceModelTarget}).
 */
export type ServerBoundOptions = Omit<BoundOptions, 'connectorId'> & InferenceModelTarget;

/**
 * Options to create a bound inference client using the {@link InferenceServerStart.getClient} API.
 */
export interface InferenceBoundClientCreateOptions extends InferenceUnboundClientCreateOptions {
  /**
   * The parameters to bind the client to.
   */
  bindTo: ServerBoundOptions;
}

/**
 * Options to create an inference client using the {@link InferenceServerStart.getClient} API.
 */
export type InferenceClientCreateOptions =
  | InferenceUnboundClientCreateOptions
  | InferenceBoundClientCreateOptions;

/**
 * Start contract of the inference plugin, exposing APIs to interact with LLMs.
 */
export interface InferenceServerStart {
  /**
   * Creates an {@link InferenceServerClient}, scoped to a request.
   *
   * @example
   * ```ts
   * const inferenceClient = myStartDeps.inference.getClient({ request });
   *
   * const chatResponse = inferenceClient.chatComplete({
   *   connectorId: 'my-connector-id',
   *   messages: [{ role: MessageRole.User, content: 'Do something' }],
   * });
   * ```
   *
   * Server features can pass a `featureId` instead of a `connectorId`. The feature's top model,
   * and its `reasoning`, are then resolved from the model settings.
   *
   * @example
   * ```ts
   * const chatResponse = inferenceClient.chatComplete({
   *   featureId: 'my-feature-id',
   *   messages: [{ role: MessageRole.User, content: 'Do something' }],
   * });
   * ```
   *
   * It is also possible to bind a client to its configuration parameters, to avoid passing connectorId
   * to every call, for example. Defining the `bindTo` parameter will return a {@link BoundInferenceClient}
   *
   * @example
   * ```ts
   * const inferenceClient = myStartDeps.inference.getClient({
   *   request,
   *   bindTo: {
   *    connectorId: 'my-connector-id',
   *    functionCalling: 'simulated',
   *   }
   * });
   *
   * const chatResponse = inferenceClient.chatComplete({
   *   messages: [{ role: MessageRole.User, content: 'Do something' }],
   * });
   * ```
   *
   * A client can also be bound to a `featureId`, so that every `chatComplete`, `output` and
   * `prompt` call uses the feature's top model.
   *
   * @example
   * ```ts
   * const inferenceClient = myStartDeps.inference.getClient({
   *   request,
   *   bindTo: { featureId: 'my-feature-id' },
   * });
   * ```
   */
  getClient: <T extends InferenceClientCreateOptions>(
    options: T
  ) => T extends InferenceBoundClientCreateOptions ? BoundInferenceClient : InferenceServerClient;

  /**
   * Creates a langchain {@link InferenceChatModel} that will be using the inference framework
   * under the hood.
   *
   * @example
   * ```ts
   * const chatModel = await myStartDeps.inference.getChatModel({
   *   request,
   *   connectorId: 'my-connector-id',
   *   chatModelOptions: {
   *    temperature: 0.3,
   *   }
   * });
   * ```
   *
   * A chat model can also be built from a `featureId`. The feature's top endpoint is resolved
   * once to load the connector exposed by `getConnector()`, and every call then goes through
   * `chatComplete({ featureId })`, so the feature's `reasoning` applies.
   *
   * @example
   * ```ts
   * const chatModel = await myStartDeps.inference.getChatModel({
   *   request,
   *   featureId: 'my-feature-id',
   *   chatModelOptions: {},
   * });
   * ```
   */
  getChatModel: (options: CreateChatModelOptions) => Promise<InferenceChatModel>;

  /**
   * Resolves the connector a feature's top endpoint runs on, without calling the model.
   * Throws the same errors as `chatComplete({ featureId })`: a request error (400) when the
   * feature has no endpoint, and an internal error when no feature endpoint resolver is registered.
   *
   * @param featureId - The inference feature to resolve the connector for
   * @param request - The Kibana request to scope the operation to
   * @returns A promise that resolves to the connector of the feature's top endpoint
   */
  resolveFeatureConnector: (
    featureId: string,
    request: KibanaRequest
  ) => Promise<InferenceConnector>;

  /**
   * Returns a list of all available inference connectors.
   *
   * @param request - The Kibana request to scope the operation to
   * @param filter - Lists the inference endpoints of another task type instead of chat models
   * @returns A promise that resolves to an array of inference connectors
   */
  getConnectorList: (
    request: KibanaRequest,
    filter?: GetConnectorListFilter
  ) => Promise<InferenceConnector[]>;

  /**
   * Retrieves the default inference connector configured for the system.
   *
   * @param request - The Kibana request to scope the operation to
   * @returns A promise that resolves to the default inference connector
   */
  getDefaultConnector: (request: KibanaRequest) => Promise<InferenceConnector | undefined>;

  /**
   * Retrieves a specific inference connector by its ID.
   *
   * @param id - The unique identifier of the connector to retrieve
   * @param request - The Kibana request to scope the operation to
   * @param filter - Looks the ID up among the inference endpoints of another task type instead of chat models
   * @returns A promise that resolves to the requested inference connector
   * @throws Error if the connector with the specified ID does not exist
   */
  getConnectorById: (
    id: string,
    request: KibanaRequest,
    filter?: GetConnectorListFilter
  ) => Promise<InferenceConnector>;

  /**
   * Retrieves several inference connectors by ID in one call, listing connectors only once.
   *
   * @param ids - The connector or stack connector alias IDs to retrieve
   * @param request - The Kibana request to scope the operation to
   * @returns A promise that resolves to a map from each requested ID to its connector; IDs that
   * match no connector are omitted
   */
  getConnectorsByIds: (
    ids: string[],
    request: KibanaRequest
  ) => Promise<Map<string, InferenceConnector>>;

  /**
   * Creates an {@link InferenceClient} using pre-scoped services instead of a
   * {@link KibanaRequest}. This is useful for background tasks (e.g. alerting rule
   * executors) that have scoped clients but no HTTP request context.
   *
   * Note: anonymization features are not available on clients created this way, and
   * inference endpoints are always called in streaming mode because the per-space
   * streaming setting cannot be read without a request.
   *
   * @param actionsClient - A pre-scoped actions client
   * @param esClient - A pre-scoped Elasticsearch client
   */
  getClientWithoutRequest: (
    actionsClient: PublicMethodsOf<ActionsClient>,
    esClient: ElasticsearchClient
  ) => InferenceClient;

  /**
   * Retrieves a specific inference connector by its ID, using pre-scoped services
   * instead of a {@link KibanaRequest}. This is useful for background tasks (e.g.
   * alerting rule executors) that have scoped clients but no HTTP request.
   *
   * @param id - The unique identifier of the connector to retrieve
   * @param actionsClient - A pre-scoped actions client
   * @param esClient - A pre-scoped Elasticsearch client
   * @returns A promise that resolves to the requested inference connector
   * @throws Error if the connector with the specified ID does not exist
   */
  getConnectorByIdWithoutClientRequest: (
    id: string,
    actionsClient: PublicMethodsOf<ActionsClient>,
    esClient: ElasticsearchClient
  ) => Promise<InferenceConnector>;

  /**
   * Retrieves a specific Elasticsearch inference endpoint by its ID.
   *
   * @param inferenceId - The unique identifier of the inference endpoint
   * @returns A promise that resolves to the inference endpoint metadata
   * @throws Error if the endpoint does not exist
   */
  getInferenceEndpointById: (inferenceId: string) => Promise<InferenceEndpoint>;

  /**
   * Installs the managed inference token usage dashboard (and its data view) into
   * the default space. Idempotent: existing assets are overwritten.
   *
   * Callers are responsible for gating this on whether token usage tracking is
   * enabled — the inference plugin no longer self-installs the dashboard.
   */
  installTokenUsageDashboard: () => Promise<void>;

  /**
   * Announces that a model's lifecycle changed (end-of-life, deprecated, preview,
   * or generally available). Each notification stores its own link, so choosing it
   * opens the Elastic Inference Service models page filtered by that notification's
   * `searchQuery`.
   *
   * Resolves `skipped_unavailable` when Notification Center is disabled, and
   * `skipped_disabled` when the model lifecycle notification type is flagged off.
   *
   * @example
   * ```ts
   * await inference.notifyModelLifecycleChange({
   *   modelId: 'gemini-3.5-flash',
   *   state: 'deprecated',
   *   title:
   *     'Google Gemini 3.5 Flash is no longer going to be supported after December 25, 2026.',
   *   searchQuery: 'gemini',
   * });
   *
   * await inference.notifyModelLifecycleChange({
   *   modelId: 'gpt-7.1',
   *   state: 'ga',
   *   title: 'OpenAI GPT-7.1 is now available',
   *   searchQuery: 'gpt',
   * });
   * ```
   */
  notifyModelLifecycleChange: (
    input: ModelLifecycleNotificationInput
  ) => Promise<ModelLifecycleNotificationResult>;
}

/**
 * Options to create an inference chat model using the {@link InferenceServerStart.getChatModel} API.
 *
 * The model is given either as a `connectorId` or as a `featureId` (see {@link InferenceModelTarget}).
 */
export type CreateChatModelOptions = {
  /**
   * The request to scope the client to.
   */
  request: KibanaRequest;
  /**
   * Callback to be used by the client to report lifecycle events.
   */
  callbacks?: InferenceCallbacks;
  /**
   * Additional parameters to be passed down to the model constructor.
   */
  chatModelOptions: Omit<InferenceChatModelBaseParams, 'connector' | 'logger'>;
} & InferenceModelTarget;
