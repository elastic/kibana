/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  CustomRequestHandlerContext,
  ElasticsearchClient,
  ISavedObjectsRepository,
  IScopedClusterClient,
  KibanaRequest,
  Logger,
  SavedObjectAttributes,
  SavedObjectsClientContract,
} from '@kbn/core/server';
import type { AxiosHeaderValue } from 'axios';
import type { LicenseType } from '@kbn/licensing-types';
import type { PublicMethodsOf } from '@kbn/utility-types';
import type * as z4 from '@kbn/zod/v4';
import type { AuthMode, ConnectorSpec } from '@kbn/connector-specs';
import type { SpaceId } from '@kbn/core-spaces-common';
import type { ConnectorTokenClient } from './lib/connector_token_client';
import type { ActionTypeExecutorResult, SubFeature, ActionTypeSource } from '../common';
import type { ActionTypeRegistry } from './action_type_registry';
import type { ActionsClient } from './actions_client';
import type { ActionsConfigurationUtilities } from './actions_config';
import type { TaskInfo } from './lib/action_executor';
import type { PluginSetupContract, PluginStartContract } from './plugin';
import type { SubActionConnector } from './sub_action_framework/sub_action_connector';
import type { ServiceParams } from './sub_action_framework/types';

export type { ActionTypeExecutorRawResult, ActionTypeExecutorResult } from '../common';
export { ActionExecutionSourceType } from './lib';
export { ConnectorUsageCollector } from './usage';
export type WithoutQueryAndParams<T> = Pick<T, Exclude<keyof T, 'query' | 'params'>>;
export type GetServicesFunction = (request: KibanaRequest) => Services;
export type GetUnsecuredServicesFunction = () => UnsecuredServices;
export type ActionTypeRegistryContract = PublicMethodsOf<ActionTypeRegistry>;
export type SpaceIdToNamespaceFunction = (spaceId?: string) => string | undefined;
export type ActionTypeConfig = Record<string, unknown>;
export type ActionTypeSecrets = Record<string, unknown>;
export type ActionTypeParams = Record<string, unknown>;
export type ConnectorTokenClientContract = PublicMethodsOf<ConnectorTokenClient>;

import type { Connector, ConnectorWithExtraFindData } from './application/connector/types';
import type { ActionExecutionSource, ActionExecutionSourceType } from './lib';
import type { ConnectorUsageCollector } from './usage';

export interface Services {
  savedObjectsClient: SavedObjectsClientContract;
  scopedClusterClient: ElasticsearchClient;
  connectorTokenClient: ConnectorTokenClient;
}

export interface UnsecuredServices {
  savedObjectsClient: ISavedObjectsRepository;
  scopedClusterClient: ElasticsearchClient;
  connectorTokenClient: ConnectorTokenClient;
}

export interface HookServices {
  scopedClusterClient: IScopedClusterClient;
}

export interface ActionsApiRequestHandlerContext {
  getActionsClient: () => ActionsClient;
  listTypes(featureId?: string): ReturnType<ActionTypeRegistry['list']>;
  getSkippedPreconfiguredConnectorIds: () => Set<string>;
  isCatalogFeatureFlagEnabled: () => boolean;
}

export type ActionsRequestHandlerContext = CustomRequestHandlerContext<{
  actions: ActionsApiRequestHandlerContext;
}>;

export interface ActionsPlugin {
  setup: PluginSetupContract;
  start: PluginStartContract;
}

// the parameters passed to an action type executor function
export interface ActionTypeExecutorOptions<
  Config extends Record<string, unknown>,
  Secrets extends Record<string, unknown>,
  Params,
> {
  actionId: string;
  services: Services | UnsecuredServices;
  config: Config;
  secrets: Secrets;
  params: Params;
  logger: Logger;
  globalAuthHeaders?: Record<string, AxiosHeaderValue>;
  taskInfo?: TaskInfo;
  configurationUtilities: ActionsConfigurationUtilities;
  source?: ActionExecutionSource<unknown>;
  request?: KibanaRequest;
  connectorUsageCollector: ConnectorUsageCollector;
  connectorTokenClient?: ConnectorTokenClientContract;
  signal?: AbortSignal;
  authMode?: AuthMode;
  profileUid?: string;
  connectorVersion?: string;
}

export type ActionResult = Connector;

export interface InMemoryConnector<
  Config extends ActionTypeConfig = ActionTypeConfig,
  Secrets extends ActionTypeSecrets = ActionTypeSecrets,
> extends ActionResult {
  secrets: Secrets;
  config: Config;
  exposeConfig?: boolean;
  isDynamic?: boolean;
  /**
   * Events are on for this in-memory connector. GET reports it for a dual type.
   */
  isInboundEventsEnabled?: boolean;
}

export type FindActionResult = ConnectorWithExtraFindData;

// signature of the action type executor function
export type ExecutorType<
  Config extends Record<string, unknown>,
  Secrets extends Record<string, unknown>,
  Params,
  ResultData,
> = (
  options: ActionTypeExecutorOptions<Config, Secrets, Params>
) => Promise<ActionTypeExecutorResult<ResultData>>;

type Validator<T> = Pick<z4.ZodType, 'parse'>;
export interface ValidatorType<T> {
  schema: Validator<T>;
  customValidator?: (value: T, validatorServices: ValidatorServices) => void;
}

export interface ValidatorServices {
  configurationUtilities: ActionsConfigurationUtilities;
}

export interface ActionValidationService {
  isHostnameAllowed(hostname: string): boolean;

  isUriAllowed(uri: string): boolean;
}

export type RenderParameterTemplates<Params extends ActionTypeParams> = (
  logger: Logger,
  params: Params,
  variables: Record<string, unknown>,
  actionId?: string
) => Params;

/** The stored connector, with its secrets decrypted. */
export interface SavedConnector<
  Config extends ActionTypeConfig = ActionTypeConfig,
  Secrets extends ActionTypeSecrets = ActionTypeSecrets,
> {
  config: Config;
  secrets: Secrets;
  isMissingSecrets: boolean;
}

export interface PreSaveConnectorHookParams<
  Config extends ActionTypeConfig = ActionTypeConfig,
  Secrets extends ActionTypeSecrets = ActionTypeSecrets,
> {
  connectorId: string;
  config: Config;
  secrets: Secrets;
  logger: Logger;
  request: KibanaRequest;
  services: HookServices;
  isUpdate: boolean;
  /** The saved config that an update replaces. */
  previousConfig?: Config;
  /**
   * Set on updates. Reads the connector as it is stored now, or `undefined` if it was deleted.
   * After a failed update, this is what anything the hooks changed must be restored to. It can
   * differ from `previousConfig` when another update was saved in the meantime.
   */
  getSavedConnector?: () => Promise<SavedConnector<Config, Secrets> | undefined>;
  /** `false` when the connector is saved with its outbound actions turned off. */
  isOutboundActionsEnabled?: boolean;
}

export interface PostSaveConnectorHookParams<
  Config extends ActionTypeConfig = ActionTypeConfig,
  Secrets extends ActionTypeSecrets = ActionTypeSecrets,
> {
  connectorId: string;
  config: Config;
  secrets: Secrets;
  logger: Logger;
  request: KibanaRequest;
  services: HookServices;
  isUpdate: boolean;
  wasSuccessful: boolean;
  /** The saved config that an update replaces. */
  previousConfig?: Config;
  /**
   * Set on updates. Reads the connector as it is stored now, or `undefined` if it was deleted.
   * After a failed update, this is what anything the hooks changed must be restored to. It can
   * differ from `previousConfig` when another update was saved in the meantime.
   */
  getSavedConnector?: () => Promise<SavedConnector<Config, Secrets> | undefined>;
  /** `false` when the connector is saved with its outbound actions turned off. */
  isOutboundActionsEnabled?: boolean;
}

export type PreDeleteConnectorHookParams<Config extends ActionTypeConfig = ActionTypeConfig> =
  PostDeleteConnectorHookParams<Config>;

export interface PostDeleteConnectorHookParams<
  Config extends ActionTypeConfig = ActionTypeConfig,
  Secrets extends ActionTypeSecrets = ActionTypeSecrets,
> {
  connectorId: string;
  config: Config;
  logger: Logger;
  request: KibanaRequest;
  services: HookServices;
}

// Params passed to cross-plugin lifecycle listeners, extending the hook params with the connector type.
// Secrets are intentionally omitted from the public listener contract to avoid exposing plaintext
// secrets to external plugins.
export type ConnectorLifecyclePostCreateParams = Omit<
  PostSaveConnectorHookParams,
  'secrets' | 'isUpdate' | 'previousConfig' | 'getSavedConnector' | 'isOutboundActionsEnabled'
> & {
  connectorType: string;
  connectorName: string;
};
export type ConnectorLifecyclePostDeleteParams = PostDeleteConnectorHookParams & {
  connectorType: string;
};

// Cross-plugin lifecycle listener for connector create/delete events.
// Registered by external plugins (e.g., Agent Builder) via the actions setup contract.
export interface ConnectorLifecycleListener {
  // Which connector types this listener applies to, or '*' for all types
  connectorTypes: string[] | '*';
  // Called after a connector is successfully created
  onPostCreate?: (params: ConnectorLifecyclePostCreateParams) => Promise<void>;
  // Called after a connector is deleted
  onPostDelete?: (params: ConnectorLifecyclePostDeleteParams) => Promise<void>;
}

export type ActionType<
  Config extends ActionTypeConfig = ActionTypeConfig,
  Secrets extends ActionTypeSecrets = ActionTypeSecrets,
  Params extends ActionTypeParams = ActionTypeParams,
  ExecutorResultData = void,
> =
  | ClassicActionType<Config, Secrets, Params, ExecutorResultData>
  | WorkflowActionType<Config, Secrets, Params, ExecutorResultData>;

export interface ActionTypeCoreFields<
  Config extends ActionTypeConfig = ActionTypeConfig,
  Secrets extends ActionTypeSecrets = ActionTypeSecrets,
  Params extends ActionTypeParams = ActionTypeParams,
> {
  id: string;
  name: string;
  maxAttempts?: number;
  minimumLicenseRequired: LicenseType;
  supportedFeatureIds: string[];
  isSystemActionType?: boolean;
  source?: ActionTypeSource;
  /**
   * Spec this type was generated from; only set for spec-backed types
   */
  spec?: ConnectorSpec;
  specs?: Map<string, ConnectorSpec>; // <specVersion, full spec>
  subFeature?: SubFeature;
  isDeprecated?: boolean;
  /**
   * Allows multiple instances of the same system action in a single rule.
   * By default, system actions can only be used once per rule.
   * Set to true to allow the same system action connector to be used multiple times.
   * Only applies to system actions (isSystemActionType: true).
   */
  allowMultipleSystemActions?: boolean;
  /**
   * Description of this connector type.
   */
  description?: string;
  /**
   * When true, the connector type supports testing.
   */
  isTestable?: boolean;
  /**
   * When true, the connector type is shown as technical preview in the UI.
   */
  isExperimental?: boolean;
  /**
   * Auth type ids from the connector spec that opted into sandbox credential injection.
   * Populated for spec-backed connectors via createConnectorTypeFromSpec.
   */
  sandboxSupportedAuthTypes?: readonly string[];
  /**
   * Per-instance check for stack connectors that are not driven by sandboxSupportedAuthTypes.
   * Also called when listing connectors, where secrets are not decrypted and are passed as an
   * empty object, so implementations should decide from config alone when possible.
   */
  isSandboxCapable?: (args: {
    config: Record<string, unknown>;
    secrets: Record<string, unknown>;
  }) => boolean;
  /**
   * Builds auth headers for sandbox credential injection from the decrypted secrets of a
   * stack connector. Headers from secretHeaders take precedence over these.
   */
  getSandboxAuthHeaders?: (args: {
    config: Record<string, unknown>;
    secrets: Record<string, unknown>;
    connectorId: string;
    connectorTokenClient?: ConnectorTokenClientContract;
    configurationUtilities: ActionsConfigurationUtilities;
    logger: Logger;
  }) => Record<string, string> | Promise<Record<string, string>>;
  /**
   * Hosts a sandbox command may send this connector's auth headers to. Spec-backed types derive
   * them from spec.sandbox; stack connectors implement it from their own config.
   */
  getSandboxHosts?: (args: { config: Record<string, unknown> }) => readonly string[];
  /**
   * Additional Kibana privileges to be checked by the actions framework.
   * Use it if you want to perform extra authorization checks based on a Kibana feature.
   * For example, you can define the privileges a users needs to have to execute
   * a Case or OsQuery system action.
   *
   * The list of the privileges follows the Kibana privileges format usually generated with `security.authz.actions.*.get(...)`.
   *
   * It only works with system actions and only when executing an action.
   * For all other scenarios they will be ignored
   */
  getKibanaPrivileges?: (args?: {
    params?: Params;
    source?: ActionExecutionSourceType;
  }) => string[];
  // Headers that should be added to every Axios request made by this action type
  globalAuthHeaders?: Record<string, AxiosHeaderValue>;
  renderParameterTemplates?: RenderParameterTemplates<Params>;
  getService?: (params: ServiceParams<Config, Secrets>) => SubActionConnector<Config, Secrets>;
  preSaveHook?: (params: PreSaveConnectorHookParams<Config, Secrets>) => Promise<void>;
  postSaveHook?: (params: PostSaveConnectorHookParams<Config, Secrets>) => Promise<void>;
  /** Runs before anything of the connector is deleted. Throw to keep the connector. */
  preDeleteHook?: (params: PreDeleteConnectorHookParams<Config>) => Promise<void>;
  postDeleteHook?: (params: PostDeleteConnectorHookParams<Config, Secrets>) => Promise<void>;
}

export type WorkflowActionType<
  Config extends ActionTypeConfig = ActionTypeConfig,
  Secrets extends ActionTypeSecrets = ActionTypeSecrets,
  Params extends ActionTypeParams = ActionTypeParams,
  ExecutorResultData = void,
> = ActionTypeCoreFields<Config, Secrets, Params> & {
  executor?: ExecutorType<Config, Secrets, Params, ExecutorResultData>;
  validate: {
    params?: ValidatorType<Params>;
    config: ValidatorType<Config>;
    secrets: ValidatorType<Secrets>;
    connector?: (config: Config, secrets: Secrets) => string | null;
  };
};

export type ClassicActionType<
  Config extends ActionTypeConfig = ActionTypeConfig,
  Secrets extends ActionTypeSecrets = ActionTypeSecrets,
  Params extends ActionTypeParams = ActionTypeParams,
  ExecutorResultData = void,
> = ActionTypeCoreFields<Config, Secrets, Params> & {
  executor: ExecutorType<Config, Secrets, Params, ExecutorResultData>;
  validate: {
    params: ValidatorType<Params>;
    config: ValidatorType<Config>;
    secrets: ValidatorType<Secrets>;
    connector?: (config: Config, secrets: Secrets) => string | null;
  };
};

export interface RawAction extends Record<string, unknown> {
  specVersion?: string;
  actionTypeId: string;
  name: string;
  isMissingSecrets: boolean;
  config: Record<string, unknown>;
  secrets: Record<string, unknown>;
  authMode?: AuthMode;
  apiKey?: string | null;
  uiamApiKey?: string | null;
  uiamApiKeyExternal?: boolean;
  hasInboundEventIdentity?: boolean;
}

export interface ActionTaskParams extends SavedObjectAttributes {
  actionId: string;
  // Saved Objects won't allow us to enforce unknown rather than any

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  params: Record<string, any>;
  apiKey?: string;
  /**
   * Id of the UIAM API key in `apiKey`. Unencrypted and mapped so the alerting API key
   * invalidation task can see this pending execution still needs the key.
   */
  uiamApiKeyId?: string;
  /**
   * True when `apiKey` is an external (user-created Cloud) UIAM API key. Marks the execution
   * fake request so the Elasticsearch cluster client does not attach the UIAM shared secret,
   * which UIAM rejects for external keys.
   */
  uiamApiKeyExternal?: boolean;
  executionId?: string;
  consumer?: string;
  source?: string;
}

export interface ActionTaskExecutorParams {
  spaceId: SpaceId;
  actionTaskParamsId: string;
}

export interface ResponseSettings {
  maxContentLength: number;
  timeout: number;
}

export interface ConnectorToken extends SavedObjectAttributes {
  id?: string;
  connectorId: string;
  tokenType: string;
  token: string;
  expiresAt?: string;
  createdAt: string;
  updatedAt?: string;
  refreshToken?: string;
  refreshTokenExpiresAt?: string;
}

export interface UserConnectorToken {
  id?: string;
  profileUid: string;
  connectorId: string;
  credentialType: string;
  credentials: Record<string, unknown>;
  expiresAt?: string;
  refreshTokenExpiresAt?: string;
  createdAt: string;
  updatedAt: string;
}

export type OAuthPersonalCredentials = SavedObjectAttributes & {
  accessToken: string;
  refreshToken?: string;
};

export interface UserConnectorOAuthToken extends UserConnectorToken {
  credentialType: 'oauth';
  credentials: OAuthPersonalCredentials;
}

// This unallowlist should only contain connector types that require a request or API key for
// execution.
export const UNALLOWED_FOR_UNSECURE_EXECUTION_CONNECTOR_TYPE_IDS = ['.index'];

export type AwsSesConfig = {
  host: string;
  port: number;
  secure: boolean;
} | null;
