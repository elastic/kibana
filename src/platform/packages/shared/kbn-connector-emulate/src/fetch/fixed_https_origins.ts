/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OpenApiDocument } from '../schema/types';
import { isRecord } from '../schema/schema_walk';
import { isGraphQLSpec } from '../protocols/graphql/graphql_protocol';
import { isMcpSpec } from '../protocols/mcp/mcp_protocol';
import { loadContractOperations } from '../protocols/openapi/load_contract_operations';
import type { EmulatorSpec } from './emulator_types';

const rootServerUrlsOf = ({ servers }: OpenApiDocument): unknown[] =>
  (Array.isArray(servers) ? servers : []).map((server) =>
    isRecord(server) ? server.url : undefined
  );

const operationServerUrlsOf = (spec: OpenApiDocument): string[] =>
  loadContractOperations(spec).flatMap(({ servers }) => servers.map(({ url }) => url));

const tokenUrlsOf = ({ components }: OpenApiDocument): unknown[] => {
  const { securitySchemes } = isRecord(components) ? components : { securitySchemes: {} };
  return Object.values(isRecord(securitySchemes) ? securitySchemes : {})
    .flatMap((scheme) => (isRecord(scheme) && isRecord(scheme.flows) ? [scheme.flows] : []))
    .flatMap((flows) => Object.values(flows))
    .flatMap((flow) => (isRecord(flow) ? [flow.tokenUrl, flow.refreshUrl] : []));
};

// Variables in the path, such as `https://api.example.com/{version}`, leave the origin fixed.
const FIXED_HTTPS_ORIGIN = /^https:\/\/[^/?#{}]+(?:[/?#]|$)/;

/** The origin of an absolute HTTPS URL whose origin has no variables, or `undefined`. */
export const fixedHttpsOrigin = (url: unknown): string | undefined =>
  typeof url === 'string' && FIXED_HTTPS_ORIGIN.test(url) ? new URL(url).origin : undefined;

/**
 * The HTTPS origins an emulator of the specs serves whatever its client is configured with: those
 * of the specs' servers, at any level, and of absolute OAuth token URLs. Origins with variables,
 * such as `https://{subdomain}.zendesk.com`, depend on the client's config, and relative URLs on a
 * server.
 */
export const fixedHttpsOrigins = (specs: Readonly<Record<string, EmulatorSpec>>): string[] => {
  // GraphQL and MCP specs have no operations by path, and are served at their endpoints.
  const urls = Object.values(specs).flatMap((spec) =>
    isGraphQLSpec(spec) || isMcpSpec(spec)
      ? [...spec.endpoints]
      : [...rootServerUrlsOf(spec), ...operationServerUrlsOf(spec), ...tokenUrlsOf(spec)]
  );
  const origins = urls.flatMap((url) => fixedHttpsOrigin(url) ?? []);
  return [...new Set(origins)].sort();
};
