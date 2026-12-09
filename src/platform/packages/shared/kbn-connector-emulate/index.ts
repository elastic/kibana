/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { createEmulatorFetch } from './src/fetch/create_emulator_fetch';
export { combineEmulators, emulatorCredential } from './src/fetch/combine_emulators';
export type { CombinedEmulator } from './src/fetch/combine_emulators';
export {
  GOOGLE_AUTHORIZATION_URL,
  JWT_BEARER,
  resolveTokenUrlAgainstServers,
} from './src/auth/token_urls';
export { issueAccessToken } from './src/contract/access_tokens';
export type { OAuthEndpoints, TokenGrant, TokenUrl } from './src/auth/token_urls';
export { createCertificateAuthority } from './src/server/certificate_authority';
export type { CertificateAuthority, CertificateKeyPair } from './src/server/certificate_authority';
export { createEmulatorProxy } from './src/server/create_emulator_proxy';
export type { EmulatorProxy, EmulatorProxyOptions } from './src/server/create_emulator_proxy';
export {
  CONTROL_PATH,
  createEmulatorControl,
  createEmulatorControlHandler,
} from './src/server/emulator_control';
export type {
  EmulatorCalls,
  EmulatorControl,
  EmulatorControlHandler,
  EmulatorControlOptions,
} from './src/server/emulator_control';
export { createEmulatorMcpHandler } from './src/server/emulator_mcp';
export type { EmulatorMcpOptions, McpControlRequest } from './src/server/emulator_mcp';
export type { ControlledEmulator } from './src/server/controlled_emulator';
export { sampleJsonSchema } from './src/engine/sample_schema';
export type { SampleJsonSchemaOptions } from './src/engine/sample_schema';
export type {
  ContractCall,
  Emulator,
  EmulatorOptions,
  EmulatorSpec,
} from './src/fetch/emulator_types';
export { REDACTED } from './src/fetch/capture_call';
export type {
  CaptureOptions,
  CapturedExchange,
  CapturedMessage,
  CapturedRequest,
} from './src/fetch/capture_call';
export type {
  EmulatorHttpOperation,
  EmulatorNamedOperation,
  EmulatorOperation,
} from './src/fetch/list_operations';
export type { DescribedContent, OperationDescription } from './src/fetch/describe_operation';
export { isGraphQLSpec } from './src/protocols/graphql/graphql_protocol';
export type { GraphQLSpec } from './src/protocols/graphql/graphql_protocol';
export { isMcpSpec } from './src/protocols/mcp/mcp_protocol';
export type { McpSpec, McpTool } from './src/protocols/mcp/mcp_protocol';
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
} from './src/engine/pagination_descriptor';
export type {
  OperationRef,
  RecordedExchange,
  Recording,
  RejectedResponse,
  ResponseFixture,
  ResponseOrigin,
  StoredResponse,
} from './src/engine/response_engine';
export type { RequestMatcher } from './src/engine/request_match';
export type { ContractAdapter, ContractProtocol, ProtocolExchange } from './src/protocols/types';
export type {
  ContractRequest,
  ContractResponse,
  NamedOperation,
  NamedOperationRef,
  Responder,
  ResponderContext,
} from './src/contract/types';
export type { Violation } from './src/schema/types';
export { applyOverlay } from './src/protocols/openapi/overlay/apply_overlay';
export { InvalidOverlayError } from './src/protocols/openapi/overlay/invalid_overlay_error';
export { JsonPathError } from './src/protocols/openapi/overlay/json_path_error';
export type {
  OverlayAction,
  OverlayDocument,
  OverlayFinding,
  OverlayResult,
} from './src/protocols/openapi/overlay/apply_overlay';
export { isAwsJsonDocument } from './src/protocols/aws_json/aws_json';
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
} from './src/contract/extensions';
export type { AwsJsonServiceInfo } from './src/protocols/aws_json/aws_json';
export { InvalidSchemaError } from './src/protocols/openapi/assert_schemas_valid';
export { loadContractOperations } from './src/protocols/openapi/load_contract_operations';
export type { ContractOperation } from './src/contract/operation';
export type { ContractSpec, JsonSchema, OpenApiDocument, SpecSchema } from './src/schema/types';
export type { InvalidSchemaFailure } from './src/protocols/openapi/assert_schemas_valid';
