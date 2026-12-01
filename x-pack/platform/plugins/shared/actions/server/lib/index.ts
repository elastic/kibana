/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export {
  validateParams,
  validateConfig,
  validateSecrets,
  validateConnector,
} from './validate_with_schema';
export { TaskRunnerFactory } from './task_runner_factory';
export type { ActionExecutorContract } from './action_executor';
export { ActionExecutor } from './action_executor';
export type { ILicenseState } from './license_state';
export { LicenseState } from './license_state';
export { verifyApiAccess } from './verify_api_access';
export { getActionTypeFeatureUsageName } from './get_action_type_feature_usage_name';
export { spaceIdToNamespace } from './space_id_to_namespace';
export {
  extractSavedObjectReferences,
  injectSavedObjectReferences,
} from './action_task_params_utils';
export type { ActionTypeDisabledReason } from './errors';
export { ActionTypeDisabledError, isErrorThatHandlesItsOwnResponse } from './errors';
export type { ActionExecutionSource, WorkflowSource } from './action_execution_source';
export {
  asSavedObjectExecutionSource,
  isSavedObjectExecutionSource,
  asHttpRequestExecutionSource,
  isHttpRequestExecutionSource,
  asNotificationExecutionSource,
  asAgentBuilderExecutionSource,
  asWorkflowExecutionSource,
  isWorkflowExecutionSource,
  isNotificationExecutionSource,
  ActionExecutionSourceType,
  NOTIFICATIONS_REQUESTER_ID,
  WORKFLOWS_NOTIFICATION_REQUESTER_ID,
} from './action_execution_source';
export { parseDate } from './parse_date';
export type { RelatedSavedObjects } from './related_saved_objects';
export { getBasicAuthHeader, combineHeadersWithBasicAuthHeader } from './get_basic_auth_header';
export {
  getSecretHeaderNames,
  mergeConfigHeadersWithSecretHeaders,
} from './merge_config_headers_with_secret_headers';
export { tryCatch } from './try_catch';
export type { TelemetryMetadata } from './token_tracking/gen_ai_token_tracking';
export { createConnectorTypeFromSpec } from './single_file_connectors/create_connector_from_spec';
export { getDeleteTokenAxiosInterceptor } from './delete_token_axios_interceptor';
export { OAuthAuthorizationService } from './oauth_authorization_service';
export type { OAuthConfig } from './oauth_authorization_service';
export { LeasePool } from './lease_pool';
export type { ClientLease } from './lease_pool';
export {
  buildClientLeaseKey,
  IN_MEMORY_CONNECTOR_REVISION,
} from './single_file_connectors/build_client_lease_key';
export {
  createConnectorNetworkSettings,
  createPlatformServices,
} from './single_file_connectors/create_connector_network_settings';
