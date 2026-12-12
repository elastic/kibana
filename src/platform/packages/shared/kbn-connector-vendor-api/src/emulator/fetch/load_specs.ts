/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ContractProtocol } from '../protocols/types';
import type { OpenApiDocument } from '../schema/types';
import type { OperationRef } from '../engine/stored_responses';
import type { NamedResponse } from '../engine/named_responses';
import { createGraphQLProtocol, isGraphQLSpec } from '../protocols/graphql/graphql_protocol';
import { createMcpProtocol, isMcpSpec } from '../protocols/mcp/mcp_protocol';
import { createJsonRpcProtocol } from '../protocols/jsonrpc/jsonrpc_protocol';
import { isJsonRpcSpec } from '../protocols/jsonrpc/openrpc';
import { isProtocolSpec } from './protocol_spec';
import type { ContractOperation } from '../contract/operation';
import type { InvalidSchemaFailure } from '../protocols/openapi/assert_schemas_valid';
import {
  loadContractOperations,
  loadValidContractOperations,
} from '../protocols/openapi/load_contract_operations';
import type { AwsJsonService } from '../protocols/aws_json/aws_json';
import { createAwsJsonService, isAwsJsonDocument } from '../protocols/aws_json/aws_json';
import type { LoadedProtocol } from './list_operations';
import type { EmulatorOptions, EmulatorSpec, InvalidSchemasMode } from './emulator_types';

const isSpecList = (specs: EmulatorOptions['specs']): specs is readonly EmulatorSpec[] =>
  Array.isArray(specs);

const toNamedSpecs = (
  specs: EmulatorOptions['specs']
): Array<readonly [string | undefined, EmulatorSpec]> =>
  isSpecList(specs) ? specs.map((spec) => [undefined, spec] as const) : Object.entries(specs);

// Loading copies and normalizes the document, which takes seconds and gigabytes for specs such
// as Microsoft Graph, so emulators created from the same document share its operations.
interface LoadedSpec {
  readonly operations: ContractOperation[];
  /** The operations left out, as their schemas have defects; still routed, so answered 404. */
  readonly broken: ContractOperation[];
  /** The defects of the broken operations' schemas. */
  readonly invalid: InvalidSchemaFailure[];
}

const loadedSpecs = new WeakMap<OpenApiDocument, Map<string, LoadedSpec>>();

const loadSpec = (
  document: OpenApiDocument,
  source: string | undefined,
  invalidSchemas: InvalidSchemasMode
): LoadedSpec => {
  const loaded = loadedSpecs.get(document) ?? new Map<string, LoadedSpec>();
  loadedSpecs.set(document, loaded);
  const key = `${invalidSchemas} ${source ?? ''}`;
  const spec =
    loaded.get(key) ??
    (invalidSchemas === 'skip'
      ? loadValidContractOperations(document, source)
      : { operations: loadContractOperations(document, source), broken: [], invalid: [] });
  loaded.set(key, spec);
  return spec;
};

// Created once per document, so that emulators created from it share the service.
const awsJsonServiceByDocument = new WeakMap<OpenApiDocument, AwsJsonService>();

const toAwsJsonService = (document: OpenApiDocument): AwsJsonService => {
  const service = awsJsonServiceByDocument.get(document) ?? createAwsJsonService(document);
  awsJsonServiceByDocument.set(document, service);
  return service;
};

/** The OpenAPI document a spec is served from, if it isn't served by a protocol of its own. */
const toDocument = (spec: EmulatorSpec): OpenApiDocument | undefined => {
  if (isProtocolSpec(spec)) {
    return undefined;
  }
  return spec;
};

export const loadSpecs = (
  specs: EmulatorOptions['specs'],
  invalidSchemas: InvalidSchemasMode
): LoadedSpec => {
  const loaded = toNamedSpecs(specs).flatMap(([source, spec]) => {
    const document = toDocument(spec);
    return document ? [loadSpec(document, source, invalidSchemas)] : [];
  });
  return {
    operations: loaded.flatMap(({ operations }) => operations),
    broken: loaded.flatMap(({ broken }) => broken),
    invalid: loaded.flatMap(({ invalid }) => invalid),
  };
};

// AWS JSON RPC services, from the documents marked with `x-amz-json`.
export const loadAwsJsonServices = (specs: EmulatorOptions['specs']): AwsJsonService[] =>
  toNamedSpecs(specs).flatMap(([, spec]) => {
    const document = toDocument(spec);
    return document && isAwsJsonDocument(document) ? [toAwsJsonService(document)] : [];
  });

export const loadProtocols = (
  specs: EmulatorOptions['specs'],
  responses: readonly NamedResponse[]
): LoadedProtocol[] =>
  toNamedSpecs(specs).flatMap(([source, spec]): LoadedProtocol[] => {
    const options = { source, responses };
    return isGraphQLSpec(spec)
      ? [{ source, protocol: 'graphql', instance: createGraphQLProtocol(spec, options) }]
      : isMcpSpec(spec)
        ? [{ source, protocol: 'mcp', instance: createMcpProtocol(spec, options) }]
        : isJsonRpcSpec(spec)
          ? [{ source, protocol: 'jsonrpc', instance: createJsonRpcProtocol(spec, options) }]
          : [];
  });

export const toProtocolEndpoints = (
  loaded: readonly LoadedProtocol[]
): Map<string, ContractProtocol> =>
  new Map(
    loaded.flatMap(({ instance }) =>
      instance.endpoints.map((endpoint) => [endpoint, instance] as const)
    )
  );

export const toOperationRef = ({
  method,
  path,
  spec: { source },
}: ContractOperation): OperationRef => ({
  method,
  path,
  ...(source === undefined ? {} : { source }),
});
