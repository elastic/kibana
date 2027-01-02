/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import './src/hapi_request_refs';

export {
  OnPreRoutingResultType,
  AuthResultType,
  OnPostAuthResultType,
  OnPreResponseResultType,
  OnPreAuthResultType,
} from './src/lifecycle';
export type {
  OnPreAuthToolkit,
  AuthenticationHandler,
  AuthHeaders,
  AuthRedirectedParams,
  AuthResult,
  AuthResultAuthenticated,
  AuthResultNotHandled,
  AuthResultParams,
  AuthResultRedirected,
  AuthToolkit,
  OnPostAuthHandler,
  OnPostAuthNextResult,
  OnPostAuthAuthzResult,
  OnPostAuthToolkit,
  OnPostAuthResult,
  OnPreAuthHandler,
  OnPreAuthNextResult,
  OnPreAuthResult,
  OnPreResponseExtensions,
  OnPreResponseHandler,
  OnPreResponseInfo,
  OnPreResponseRender,
  OnPreResponseResult,
  OnPreResponseResultNext,
  OnPreResponseResultRender,
  OnPreResponseToolkit,
  OnPreRoutingHandler,
  OnPreRoutingResult,
  OnPreRoutingResultNext,
  OnPreRoutingResultRewriteUrl,
  OnPreRoutingToolkit,
} from './src/lifecycle';

export type {
  IContextProvider,
  IContextContainer,
  HandlerContextType,
  HandlerFunction,
  HandlerParameters,
  Headers,
  KnownHeaders,
  KnownKeys,
  ResponseHeaders,
  StringKeysAsVals,
  KibanaRequest,
  KibanaRequestAuth,
  KibanaRequestEvents,
  KibanaRequestRoute,
  KibanaRequestRouteOptions,
  KibanaRequestState,
  KibanaRouteOptions,
  RequestHandlerWrapper,
  RequestHandler,
  RequestHandlerContextBase,
  ResponseError,
  CustomHttpResponseOptions,
  FileHttpResponseOptions,
  HttpResponseOptions,
  HttpResponsePayload,
  IKibanaResponse,
  RedirectResponseOptions,
  ResponseErrorAttributes,
  ErrorHttpResponseOptions,
  RouteConfigOptions,
  RouteMethod,
  DestructiveRouteMethod,
  RouteConfig,
  RouteConfigOptionsBody,
  RouteContentType,
  SafeRouteMethod,
  OnRequestValidationError,
  RequestValidationError,
  RequestValidationErrorHandler,
  RouteValidationFunction,
  RouteValidationResultFactory,
  RouteValidationSpec,
  RouteValidatorConfig,
  RouteValidatorOptions,
  IRouter,
  RouteRegistrar,
  RouterRoute,
  RegisteredRouteInfo,
  RegisteredRoutePathParameter,
  RegisteredRouteQueryParameter,
  RegisteredRouteBodyRules,
  GetRegisteredRoutesOptions,
  RouterDeprecatedApiDetails,
  RouterAccessDeprecatedApiDetails,
  RouterRouteDeprecatedApiDetails,
  IKibanaSocket,
  KibanaErrorResponseFactory,
  KibanaRedirectionResponseFactory,
  KibanaNotModifiedResponseFactory,
  KibanaSuccessResponseFactory,
  KibanaResponseFactory,
  LifecycleResponseFactory,
  RawRequest,
  FakeRawRequest,
  RouteValidator,
  RouteValidatorRequestAndResponses,
  RouteValidatorFullConfigRequest,
  RouteValidatorFullConfigResponse,
  LazyValidator,
  RouteAccess,
  AuthzDisabled,
  AuthzEnabled,
  RouteAuthz,
  RouteAuthc,
  AuthcDisabled,
  AuthcEnabled,
  AuthcMinimal,
  AuthcOptional,
  Privilege,
  PrivilegeSet,
  Privileges,
  AllRequiredCondition,
  AnyRequiredCondition,
  RouteSecurity,
  RouteSecurityGetter,
  InternalRouteSecurity,
  RouteDeprecationInfo,
  PostValidationMetadata,
  AnyKibanaRequest,
  RequestTiming,
  Timer,
  TimingEvent,
  RequestTimingState,
} from './src/router';
export {
  validBodyOutput,
  RouteValidationError,
  getRequestValidation,
  getResponseValidation,
  isFullValidatorContainer,
  isKibanaResponse,
  ReservedPrivilegesSet,
} from './src/router';

export type { ICspConfig } from './src/csp';

export type { IExternalUrlConfig } from './src/external_url';

export type { IHttpEluMonitorConfig } from './src/elu_monitor';

export type { IBasePath } from './src/base_path';

export type {
  SessionStorage,
  SessionStorageFactory,
  SessionCookieValidationResult,
  SessionStorageCookieOptions,
  SessionStorageSetOptions,
} from './src/session_storage';

export type { GetAuthState, IsAuthenticated } from './src/auth_state';
export { AuthStatus } from './src/auth_state';

export type { IAuthHeadersStorage, SetAuthHeaders, GetAuthHeaders } from './src/auth_headers';

export type {
  HttpSelfUnauthorizedErrorHandler,
  HttpSelfUnauthorizedErrorHandlerOptions,
  HttpSelfUnauthorizedErrorHandlerNotHandledResult,
  HttpSelfUnauthorizedErrorHandlerResult,
  HttpSelfUnauthorizedErrorHandlerRetryParams,
  HttpSelfUnauthorizedErrorHandlerRetryResult,
  HttpSelfUnauthorizedErrorHandlerToolkit,
} from './src/self_client_unauthorized_error_handler';
export type {
  HttpSelfCredentialRefresher,
  HttpSelfCredentialRefresherNotHandledResult,
  HttpSelfCredentialRefresherOptions,
  HttpSelfCredentialRefresherRejectParams,
  HttpSelfCredentialRefresherRejectResult,
  HttpSelfCredentialRefresherReplaceParams,
  HttpSelfCredentialRefresherReplaceResult,
  HttpSelfCredentialRefresherResult,
  HttpSelfCredentialRefresherToolkit,
} from './src/self_client_credential_refresher';

export type {
  HttpAuth,
  HttpServerInfo,
  HttpServicePreboot,
  HttpServiceSetup,
  HttpServiceStart,
  HttpSelfFetchHeaders,
  HttpSelfFetchOptions,
  HttpSelfFetchQuery,
  HttpSelfResponse,
  HttpSelfScopedClient,
  HttpSelfService,
  HttpProtocol,
} from './src/http_contract';

export type {
  AddVersionOpts,
  VersionedRouteRequestValidation,
  VersionedRouteResponseValidation,
  ApiVersion,
  VersionedRouteValidation,
  VersionedRoute,
  VersionedRouteConfig,
  VersionedRouteRegistrar,
  VersionedRouter,
  VersionedRouteCustomResponseBodyValidation,
  VersionedResponseBodyValidation,
  VersionedRouterRoute,
} from './src/versioning';

export type { IStaticAssets } from './src/static_assets';
