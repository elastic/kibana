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
  issueAccessToken,
  JWT_BEARER,
  resolveTokenUrlAgainstServers,
} from './src/openapi/token_endpoints';
export type { OAuthEndpoints, TokenGrant, TokenUrl } from './src/openapi/token_endpoints';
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
} from './src/fetch/create_emulator_fetch';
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
export { isGraphQLSpec } from './src/graphql/graphql_protocol';
export type { GraphQLSpec } from './src/graphql/graphql_protocol';
export { isMcpSpec } from './src/mcp/mcp_protocol';
export type { McpSpec, McpTool } from './src/mcp/mcp_protocol';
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
} from './src/engine/paginate';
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
export type {
  ContractAdapter,
  ContractProtocol,
  ContractRequest,
  ContractResponse,
  NamedOperation,
  NamedOperationRef,
  ProtocolExchange,
  Responder,
  ResponderContext,
  Violation,
} from './src/contract/types';
export {
  AGLIO_REFERENCE_FORMATS,
  convertAglioReference,
  isAglioReferenceFormat,
} from './src/aglio';
export type { AglioReferenceFormat, AglioReferenceOptions } from './src/aglio';
export { convertDuoReference, DUO_REFERENCE_FORMATS, isDuoReferenceFormat } from './src/duo';
export type { DuoReferenceFormat, DuoReferenceOptions } from './src/duo';
export {
  convertRaml2HtmlReference,
  isRaml2HtmlReferenceFormat,
  RAML2HTML_REFERENCE_FORMATS,
} from './src/raml2html';
export type { Raml2HtmlReferenceFormat, Raml2HtmlReferenceOptions } from './src/raml2html';
export {
  convertSlateReference,
  isSlateReferenceFormat,
  SLATE_REFERENCE_FORMATS,
} from './src/slate';
export type { SlateReferenceFormat, SlateReferenceOptions } from './src/slate';
export { convertHtmlReference, HTML_REFERENCE_FORMATS, isHtmlReferenceFormat } from './src/html';
export type { HtmlReferenceFormat, HtmlReferenceOptions } from './src/html';
export {
  convertMarkdownReference,
  isMarkdownReferenceFormat,
  MARKDOWN_REFERENCE_FORMATS,
  readLlmsIndex,
} from './src/markdown';
export type {
  MarkdownReferenceFormat,
  MarkdownReferenceOptions,
  MarkdownReferencePage,
} from './src/markdown';
export { applyOverlay, InvalidOverlayError, JsonPathError } from './src/overlay';
export type { OverlayAction, OverlayDocument, OverlayFinding, OverlayResult } from './src/overlay';
export {
  AWS_JSON_EXTENSION,
  convertSmithy,
  isAwsJsonDocument,
  isSmithyModel,
  toAwsJsonDocument,
} from './src/smithy';
export type { AwsJsonServiceInfo, ConvertSmithyOptions, SmithyModel } from './src/smithy';
export {
  convertDiscovery,
  convertSwagger2,
  InvalidSchemaError,
  isDiscoveryDocument,
  loadContractOperations,
} from './src/openapi';
export type {
  ContractOperation,
  ContractSpec,
  InvalidSchemaFailure,
  OpenApiDocument,
  SpecSchema,
} from './src/openapi';
