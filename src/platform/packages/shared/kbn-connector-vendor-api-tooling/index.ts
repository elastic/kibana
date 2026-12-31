/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { createEmulatorFetch } from './src/emulator/fetch/create_emulator_fetch';
export { combineEmulators, emulatorCredential } from './src/emulator/fetch/combine_emulators';
export { fixedHttpsOrigin, fixedHttpsOrigins } from './src/emulator/fetch/fixed_https_origins';
export type { CombinedEmulator } from './src/emulator/fetch/combine_emulators';
export {
  GOOGLE_AUTHORIZATION_URL,
  JWT_BEARER,
  resolveTokenUrlAgainstServers,
} from './src/emulator/auth/token_urls';
export { issueAccessToken } from './src/emulator/contract/access_tokens';
export type { OAuthEndpoints, TokenGrant, TokenUrl } from './src/emulator/auth/token_urls';
export { createCertificateAuthority } from './src/emulator/server/certificate_authority';
export type {
  CertificateAuthority,
  CertificateKeyPair,
} from './src/emulator/server/certificate_authority';
export { createEmulatorProxy } from './src/emulator/server/create_emulator_proxy';
export type {
  EmulatorProxy,
  EmulatorProxyOptions,
} from './src/emulator/server/create_emulator_proxy';
export {
  CONTROL_PATH,
  createEmulatorControl,
  createEmulatorControlHandler,
} from './src/emulator/server/emulator_control';
export type {
  EmulatorCalls,
  EmulatorControl,
  EmulatorControlHandler,
  EmulatorControlOptions,
} from './src/emulator/server/emulator_control';
export { createEmulatorMcpHandler } from './src/emulator/server/emulator_mcp';
export type { EmulatorMcpOptions, McpControlRequest } from './src/emulator/server/emulator_mcp';
export { sampleJsonSchema } from './src/emulator/engine/sample_schema';
export type { SampleJsonSchemaOptions } from './src/emulator/engine/sample_schema';
export type {
  ContractCall,
  Emulator,
  EmulatorOptions,
  EmulatorSpec,
} from './src/emulator/fetch/emulator_types';
export { REDACTED } from './src/emulator/fetch/capture_call';
export type {
  CaptureOptions,
  CapturedExchange,
  CapturedMessage,
  CapturedRequest,
} from './src/emulator/fetch/capture_call';
export type {
  EmulatorHttpOperation,
  EmulatorNamedOperation,
  EmulatorOperation,
} from './src/emulator/fetch/list_operations';
export type {
  DescribedContent,
  OperationDescription,
} from './src/emulator/fetch/describe_operation';
export { isGraphQLSpec } from './src/emulator/protocols/graphql/graphql_protocol';
export type { GraphQLSpec } from './src/emulator/protocols/graphql/graphql_protocol';
export { isMcpSpec } from './src/emulator/protocols/mcp/mcp_protocol';
export type { McpSpec, McpTool } from './src/emulator/protocols/mcp/mcp_protocol';
export type {
  CursorRequest,
  NextUrlRequest,
  OffsetRequest,
  PageNumberRequest,
  PaginatedOperation,
  PaginationDescriptor,
  PaginationEnd,
  PaginationOptions,
  PaginationParameterLocation,
} from './src/emulator/engine/pagination_descriptor';
export type {
  OperationRef,
  RecordedExchange,
  Recording,
  RejectedResponse,
  ResponseFixture,
} from './src/emulator/engine/stored_responses';
export type {
  ContractRequest,
  ContractResponse,
  NamedOperation,
  NamedOperationRef,
  Responder,
  ResponderContext,
} from './src/emulator/contract/types';
export type { Violation } from './src/emulator/schema/types';
export { applyOverlay } from './src/emulator/protocols/openapi/overlay/apply_overlay';
export { InvalidOverlayError } from './src/emulator/protocols/openapi/overlay/invalid_overlay_error';
export type {
  OverlayAction,
  OverlayDocument,
  OverlayFinding,
  OverlayResult,
} from './src/emulator/protocols/openapi/overlay/apply_overlay';
export { isAwsJsonDocument } from './src/emulator/protocols/aws_json/aws_json';
export {
  AWS_JSON_EXTENSION,
  COLLECTION_FORMAT_EXTENSION,
  DOCUMENT_EXTENSIONS,
  MS_PATHS_EXTENSION,
  MS_SKIP_URL_ENCODING_EXTENSION,
  OPTIONAL_FIXED_QUERY_EXTENSION,
  PATH_PARAMETER_EXTENSION,
  SPEC_OBJECT_EXTENSIONS,
  XML_MAP_EXTENSION,
} from './src/emulator/contract/extensions';
export type { AwsJsonServiceInfo } from './src/emulator/protocols/aws_json/aws_json';
export { InvalidSchemaError } from './src/emulator/protocols/openapi/assert_schemas_valid';
export { loadContractOperations } from './src/emulator/protocols/openapi/load_contract_operations';
export type { ContractOperation } from './src/emulator/contract/operation';
export type { ContractSpec, JsonSchema, OpenApiDocument } from './src/emulator/schema/types';
export type { InvalidSchemaFailure } from './src/emulator/protocols/openapi/assert_schemas_valid';
export { checkDeclarativeSpec } from './src/portability/check_declarative_spec';
export type { DeclarativeSpecCheck } from './src/portability/check_declarative_spec';
export { classifyReason } from './src/portability/classify_reason';
export {
  FORMAT_ISSUES,
  FRAMEWORK_ISSUES,
  PORTABILITY_CODES,
} from './src/portability/portability_codes';
export type {
  PortabilityBlocker,
  PortabilityCode,
  PortabilityReasonCode,
  PortabilityState,
} from './src/portability/portability_codes';
export { portConnectors } from './src/portability/port_connectors';
export type { PortabilityResult, PortConnectorsOptions } from './src/portability/port_connectors';
export { collectPortability } from './src/portability/collect_portability';
export type { PortabilityDocument } from './src/portability/collect_portability';
export { vendorSpecFactsOf } from './src/portability/vendor_spec_facts';
export type { VendorSpecFacts, VendorSpecStatus } from './src/portability/vendor_spec_facts';
export { serializeDocuments } from './src/shared/common/serialize_documents';
