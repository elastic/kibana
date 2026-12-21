/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export type { SecurityServiceSetup, SecurityServiceStart } from './src/contracts';
export type {
  CoreAuthenticationService,
  FakeRequestEnricher,
  FakeRequestUserFields,
} from './src/authc';
export type { CoreAuditService } from './src/audit';
export type {
  CoreServiceAccountsService,
  CreateServiceAccountServerParams,
  DeleteServiceAccountOptions,
  DeleteServiceAccountResult,
  ServiceAccountPlatformAssumer,
} from './src/service_accounts';
export type {
  CoreOlsService,
  CoreScopedOlsService,
  OlsFilterVisibleParams,
  OlsGetPermissionsParams,
  OlsGetReadFilterParams,
  OlsObjectAccessParams,
  OlsValidateInitialAclParams,
} from './src/ols';
export type {
  CoreServiceAccountsSetup,
  ServiceAccountWorkloadDetails,
  ServiceAccountWorkloadLocator,
  ServiceAccountWorkloadResolver,
  ServiceAccountWorkloadTypeRegistration,
} from './src/service_account_workloads';
export {
  SERVICE_ACCOUNT_WORKLOAD_BINDING_CHANGES_MAX,
  SERVICE_ACCOUNT_WORKLOAD_ID_MAX_LENGTH,
  SERVICE_ACCOUNT_WORKLOAD_TYPE_DESCRIPTION_MAX_LENGTH,
  SERVICE_ACCOUNT_WORKLOAD_TYPE_MAX_LENGTH,
  SERVICE_ACCOUNT_WORKLOAD_TYPE_NAME_MAX_LENGTH,
  SERVICE_ACCOUNT_WORKLOAD_TYPE_REGEX,
} from './src/service_account_workloads';
export { SERVICE_ACCOUNT_ID_MAX_LENGTH } from '@kbn/core-security-common';
export type {
  AuthenticatedPrincipal,
  ServiceAccount,
  CreateServiceAccountParams,
  ServiceAccountWorkloadBinder,
  ServiceAccountWorkloadBinding,
  BindServiceAccountWorkloadParams,
  ServiceAccountWorkloadBindingChange,
  ServiceAccountWorkloadBindingChangeError,
  ServiceAccountWorkloadBindingChangeResult,
  ServiceAccountWorkloadRef,
  ServiceAccountWorkloadCoordinates,
  ServiceAccountWorkloadRequestParams,
  ServiceAccountBoundWorkload,
  ServiceAccountSummary,
} from '@kbn/core-security-common';
export type {
  CoreSecurityDelegateContract,
  AuthenticationServiceContract,
  AuthorizationServiceContract,
  OlsServiceContract,
  AuditServiceContract,
  ServiceAccountsServiceContract,
  CoreSecurityDelegateHandle,
  CoreSecurityDelegateServiceAccounts,
  ResolvedServiceAccountWorkload,
  ResolveBoundWorkloadsOptions,
  ServiceAccountBoundWorkloadRef,
} from './src/api_provider';
export type {
  SecurityRequestHandlerContext,
  AuthcRequestHandlerContext,
  AuthzRequestHandlerContext,
  UiamAuthzRequestHandlerContext,
  UiamAuthcRequestHandlerContext,
  AuditRequestHandlerContext,
} from './src/request_handler_context';
export type {
  AuditEvent,
  AuditHttp,
  AuditKibana,
  AuditRequest,
} from './src/audit_logging/audit_events';
export type { AuditLogger } from './src/audit_logging/audit_logger';

export type * from './src/authentication';

export type { KibanaPrivilegesType, ElasticsearchPrivilegesType } from './src/roles';
export {
  isCreateRestAPIKeyParams,
  extractApiKeyIdFromAuthzHeader,
  decodeApiKeyId,
  HTTPAuthorizationHeader,
} from './src/authentication';
export {
  hasUiamCredential,
  isUiamCredential,
  isUiamBearerCredential,
  isExpiredApiKey,
  isMissingApiKey,
  isRevokedApiKey,
  UIAM_ERROR_CODES,
  UIAM_INTERNAL_CALLER_ATTESTATION_HEADER,
  ES_CLIENT_AUTHENTICATION_HEADER,
  deriveInternalCallerAttestation,
  markExternalUiamCredential,
  isExternalUiamCredential,
  resolveUiamClientAuthentication,
  createUiamAssertionSigner,
} from './src/uiam';
export type { CoreFipsService } from './src/fips';
export {
  AuthzDisabled,
  AuthzOptOutReason,
  unwindNestedSecurityPrivileges,
  groupSecurityPrivileges,
  flattenSecurityPrivileges,
} from './src/authz';
export type { CoreAuthorizationService } from './src/authz';
export { ApiPrivileges, ApiOperation } from './src/api_privileges';
export type {
  UiamProjectType,
  UiamClientAuthenticationParams,
  UiamAssertionSigner,
  UiamAssertionSignerParams,
  CoreUiamAuthorizationService,
  CoreUiamAuthenticationService,
  UiamInternalCredentialHeaders,
} from './src/uiam';
