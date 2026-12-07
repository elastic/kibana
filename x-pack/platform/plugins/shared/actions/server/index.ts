/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { PublicMethodsOf } from '@kbn/utility-types';
import type { PluginInitializerContext, PluginConfigDescriptor } from '@kbn/core/server';
import type { ActionsConfig } from './config';
import { configSchema } from './config';
import type { ActionsClient as ActionsClientClass } from './actions_client';
import type { ActionsAuthorization as ActionsAuthorizationClass } from './authorization/actions_authorization';

export type { IUnsecuredActionsClient } from './unsecured_actions_client/unsecured_actions_client';
export { UnsecuredActionsClient } from './unsecured_actions_client/unsecured_actions_client';
export type ActionsClient = PublicMethodsOf<ActionsClientClass>;
export type ActionsAuthorization = PublicMethodsOf<ActionsAuthorizationClass>;

export type {
  ActionsPlugin,
  ActionResult,
  ActionTypeExecutorOptions,
  ActionType,
  ClassicActionType,
  InMemoryConnector,
  ActionsApiRequestHandlerContext,
  ConnectorLifecycleListener,
  ConnectorLifecyclePostCreateParams,
  ConnectorLifecyclePostDeleteParams,
} from './types';

export type {
  ConnectorEventEmitParams,
  ConnectorEventEmitter,
  DispatchConnectorEventsResult,
} from './inbound';

export type {
  ConnectorWithExtraFindData as FindActionResult,
  Connector,
  ConnectorType,
} from './application/connector/types';

export type { PluginSetupContract, PluginStartContract } from './plugin';
export type {
  CatalogManifestAssetEntry,
  CatalogManifestDefinitionEntry,
  CatalogManifestUpdate,
  CatalogRequestOptions,
  CatalogSource,
  CatalogVerifier,
  CheckCatalogManifestUpdate,
  CatalogFileReader,
  ConnectorCatalogSourceRegistration,
} from './lib/connector_catalog';
// For tooling that builds a connector catalog, such as connectorCatalogEpr's dev script.
export { parseDeclarativeConnectorSpec } from './lib/declarative_connectors';
export { RelayRequestError } from './lib/relay';
export type {
  RelayBinding,
  RelayCallbackResponse,
  RelayClaimResponse,
  RelayClientContract,
  RelayInstallRequest,
  RelayInstallResponse,
  RelayTriggerInput,
  RelayTriggerResponse,
} from './lib/relay';

export {
  asSavedObjectExecutionSource,
  asHttpRequestExecutionSource,
  asNotificationExecutionSource,
  asAgentBuilderExecutionSource,
  asWorkflowExecutionSource,
  isNotificationExecutionSource,
  getBasicAuthHeader,
  NOTIFICATIONS_REQUESTER_ID,
  WORKFLOWS_NOTIFICATION_REQUESTER_ID,
} from './lib';
export { ACTION_SAVED_OBJECT_TYPE } from './constants/saved_objects';

export const plugin = async (initContext: PluginInitializerContext) => {
  const { ActionsPlugin } = await import('./plugin');
  return new ActionsPlugin(initContext);
};

export { SubActionConnector } from './sub_action_framework/sub_action_connector';
export { CaseConnector } from './sub_action_framework/case';
export type { ServiceParams } from './sub_action_framework/types';

export const config: PluginConfigDescriptor<ActionsConfig> = {
  schema: configSchema,
  exposeToBrowser: {
    // recipient_allowlist is not exposed because it may contain sensitive information
    email: { domain_allowlist: true, recipient_allowlist: false, services: { enabled: true } },
    webhook: { ssl: { pfx: { enabled: true } } },
    auth: { ears: { enabled: true, enableExperimental: true } },
    inboundEvents: { enabled: true },
    catalog: { enabled: true },
  },
};

export { urlAllowListValidator } from './sub_action_framework/helpers';
export { ActionExecutionSourceType } from './lib/action_execution_source';
