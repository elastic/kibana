/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { config, HttpConfig } from './src/http_config';
export type { HttpConfigType } from './src/http_config';
export { HttpService } from './src/http_service';
export { HttpServer } from './src/http_server';
export type { HttpServerSetup } from './src/http_server';
export type {
  InternalHttpServicePreboot,
  InternalHttpServiceSetup,
  InternalHttpServiceStart,
} from './src/internal_http_contract';
export { BasePath } from './src/base_path_service';
export { CDN_ENABLED_FEATURE_FLAG } from './src/cdn_config';
export { type InternalStaticAssets, StaticAssets } from './src/static_assets';

export { cspConfig, CspConfig, type CspConfigType } from './src/csp';

export {
  externalUrlConfig,
  ExternalUrlConfig,
  type ExternalUrlConfigType,
} from './src/external_url';

export type { PermissionsPolicyConfigType } from './src/permissions_policy';

export {
  analyzeLegacyPolicy,
  getReportingEndpoint,
  KNOWN_PERMISSIONS_POLICY_DIRECTIVES,
  permissionsPolicyConfig,
} from './src/permissions_policy';

export { createCookieSessionStorageFactory } from './src/cookie_session_storage';

export {
  classifyProvenance,
  createProvenanceTelemetryPostAuthHandler,
  PROVENANCE_TELEMETRY_COUNTER_TYPE,
} from './src/provenance_telemetry';

export { ContextService } from './src/context/context_service';
export type { InternalContextPreboot, InternalContextSetup } from './src/context/context_service';
