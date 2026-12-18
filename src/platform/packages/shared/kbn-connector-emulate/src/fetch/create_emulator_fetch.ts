/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { once } from 'lodash';
import type {
  ContractProtocol,
  ContractRequest,
  ContractResponse,
  NamedOperationRef,
  Responder,
  ResponderContext,
  Violation,
} from '../contract/types';
import type {
  OperationRef,
  PreparedFixtures,
  Recording,
  RejectedResponse,
  ResponseFixture,
  ResponseOrigin,
} from '../engine/response_engine';
import type { NamedResponse } from '../engine/named_responses';
import { collectNamedResponses, rejectUnknownNamedResponses } from '../engine/named_responses';
import { createResponseEngine } from '../engine/response_engine';
import type { PaginationOptions } from '../engine/paginate';
import { withPagination } from '../engine/paginate';
import { sampleBoundaryResponse, sampleResponse } from '../engine/sample_response';
import type { GraphQLSpec } from '../graphql/graphql_protocol';
import { createGraphQLProtocol, isGraphQLSpec, toEndpoint } from '../graphql/graphql_protocol';
import type { McpSpec } from '../mcp/mcp_protocol';
import { createMcpProtocol, isMcpSpec } from '../mcp/mcp_protocol';
import type { ContractOperation, InvalidSchemaFailure, OpenApiDocument } from '../openapi';
import { serverNamesHost } from '../openapi/names_host';
import { loadContractOperations, loadValidContractOperations } from '../openapi';
import type { OperationMatch } from '../openapi/match_operation';
import { createOperationMatcher } from '../openapi/match_operation';
import { createOpenApiAdapter } from '../openapi/openapi_adapter';
import type { OAuthEndpoints, TokenEndpoints } from '../openapi/token_endpoints';
import {
  findAuthorizationEndpoints,
  findTokenEndpoints,
  listAuthorizationEndpoints,
  listTokenEndpoints,
  readsAsAuthorizationRequest,
  readsAsTokenRequest,
  respondToAuthorizationRequest,
  respondToTokenRequest,
  toGrantMap,
} from '../openapi/token_endpoints';
import { isJsonMediaType } from '../openapi/validate_content';
import { insufficientScopeChallenge } from '../openapi/validate_security';
import type { AwsJsonRejection, AwsJsonService } from '../aws/aws_json';
import { createAwsJsonService, isAwsJsonDocument } from '../aws/aws_json';
import { serializeXmlBody } from '../xml/serialize_xml_body';
import type { OperationDescription } from './describe_operation';
import { describeOperation } from './describe_operation';
import type { EmulatorOperation, LoadedProtocol } from './list_operations';
import { listOperations } from './list_operations';
import type { CaptureOptions, CapturedExchange } from './capture_call';
import {
  checkCaptureOptions,
  createCaptureExchange,
  createCaptureWindow,
  DEFAULT_MAX_CAPTURED_CALLS,
  toCredentialNames,
} from './capture_call';

/** One request the mock received, for assertions in tests. */
export interface ContractCall {
  /** `METHOD url` as the connector sent it, without the query string. */
  readonly request: string;
  /** The matched operation's `operationId`, or `METHOD /path` when it has none. */
  readonly operation?: string;
  /**
   * The matched operation: its method (lowercase) and path template, or its name for protocols
   * such as GraphQL; and, for named specs, the spec's name.
   */
  readonly matched?: OperationRef | NamedOperationRef;
  /**
   * Set for a protocol request that executed no operation, such as GraphQL root fields that all
   * sit behind `@skip`: the spec's name, for named specs.
   */
  readonly source?: string;
  /** Set for named operations: whether the operation only reads, e.g. a GraphQL query. */
  readonly readOnly?: boolean;
  /** Set for GraphQL: the types the request names, in fragments and variables. */
  readonly namedTypes?: readonly string[];
  /** Set for GraphQL: the root fields the request's document mentions, called or not. */
  readonly namedRootFields?: readonly string[];
  /**
   * Set for protocol messages that call no vendor operation, such as MCP's `initialize`;
   * `operation` names the message.
   */
  readonly protocolMessage?: true;
  /**
   * Set for requests to the token or authorization URL of an OAuth 2 flow, which the mock answers
   * itself.
   */
  readonly token?: true;
  /** Set with `token` when the grant has the response carry the access token somewhere else. */
  readonly accessTokenPath?: string;
  /**
   * Set for answered OpenAPI operations: whether the response came from a fixture set while the
   * emulator runs (`runtime-fixture`), a fixture, a recording, the spec's examples and samples
   * (`generated`), or a `respond` that answered without deferring to the default chain
   * (`responder`).
   */
  readonly responseSource?: ResponseOrigin | 'generated' | 'responder';
  /** Set by `combineEmulators`: the connector whose emulator answered the request. */
  readonly connector?: string;
  readonly status: number;
  readonly requestViolations: readonly Violation[];
  readonly responseViolations: readonly Violation[];
  /**
   * Set with `capture`: the headers, query and bodies the request sent and its answer had, with
   * secrets redacted. Only the latest `maxCalls` calls keep it. Calls recorded by one request,
   * such as the tool calls of an MCP batch, share it.
   */
  readonly captured?: CapturedExchange;
  /**
   * Set with `checkScopes: 'report'` when the bearer token lacks scopes the operation needs; the
   * request was answered as if the token had them.
   */
  readonly scopeViolations?: readonly Violation[];
}

/**
 * An OpenAPI 3.x document, including one of an AWS JSON RPC service marked with `x-amz-json`; or
 * a spec of a protocol with its own endpoints, GraphQL or MCP.
 */
export type EmulatorSpec = OpenApiDocument | GraphQLSpec | McpSpec;

/**
 * What to do with operations whose schemas have defects that break validation: fail to load
 * (`throw`, the default), or leave them out and list them in `invalidOperations` (`skip`), as a
 * recorder does so a broken operation no action calls doesn't stop the others. A request for a
 * left-out operation is answered 404 naming it, not routed to another operation it also fits.
 */
export type InvalidSchemasMode = 'throw' | 'skip';

export interface EmulatorOptions extends PaginationOptions {
  /**
   * The vendor specs the connector targets, e.g. both API versions it calls. Named specs (such
   * as `{ v1, v2 }`) let `calls`, fixtures, recordings and pagination tell their operations apart.
   */
  readonly specs: readonly EmulatorSpec[] | Readonly<Record<string, EmulatorSpec>>;
  /**
   * Hand-written responses, served in preference to everything else. They name an OpenAPI
   * operation by method and path template, and a GraphQL or MCP one by name.
   */
  readonly fixtures?: readonly ResponseFixture[];
  /** Responses captured from the vendor, served when they still conform to the spec. */
  readonly recordings?: readonly Recording[];
  /**
   * Answers OpenAPI operations in front of the default chain: fixtures, recordings, then
   * examples or samples. `context.next()` gives the default chain's answer, and `context.state`
   * keeps what the responder needs across requests, e.g. to read back what it created. Answers
   * may be promises, and are validated like any other.
   */
  readonly respond?: Responder;
  /**
   * Called with each call as it is recorded, e.g. to log requests as they arrive, and with the
   * `fetch` input that produced it. Calls are recorded as their request is answered, so several
   * requests in flight at once finish in any order; the input is what ties a call to its own
   * request, which their order in `calls` doesn't.
   */
  readonly onCall?: (call: ContractCall, request: RequestInfo | URL) => void;
  /**
   * How the default chain samples responses the spec has no example for: `typical` values, or
   * values at the schema's upper bounds (`boundary`), which also skips examples.
   */
  readonly sampling?: 'typical' | 'boundary';
  /**
   * Answer 403 `insufficient_scope` when a bearer token the mock issued lacks the scopes an
   * operation's OAuth 2 requirements list. Off by default, as some specs declare scopes loosely.
   * `'report'` answers the request as usual and lists the missing scopes in the call's
   * `scopeViolations`, so a recorder sees every request a handler would send.
   */
  readonly checkScopes?: boolean | 'report';
  /**
   * Adds the headers, query and bodies of each exchange to its calls (`captured`), with the values
   * of keys that may hold secrets redacted. Off by default, as captures take memory; `true` uses
   * the defaults: the latest 100 calls keep theirs, and bodies are cut at 8 KiB.
   */
  readonly capture?: boolean | CaptureOptions;
  /** What to do with operations whose schemas are broken; see {@link InvalidSchemasMode}. */
  readonly invalidSchemas?: InvalidSchemasMode;
  /**
   * OpenAPI operations, by source, method and path template, that win over the same method and
   * path in other sources, e.g. the ones a recorder found before when two specs describe one path.
   */
  readonly preferredOperations?: ReadonlyArray<{
    readonly source?: string;
    readonly method: string;
    readonly path: string;
  }>;
  /**
   * OAuth 2 token and authorization URLs the specs don't declare, such as those of the
   * connector's auth types, answered like the specs' own.
   */
  readonly oauth?: OAuthEndpoints;
}

export interface Emulator {
  readonly fetch: typeof fetch;
  /**
   * Whether a request with this method and URL is for one of the specs: an operation's path
   * (with any method), a token URL, or a GraphQL or MCP endpoint. Records no call.
   */
  readonly answers: (method: string, url: URL) => boolean;
  /**
   * Like `answers`, but only through a server that names the URL's host. A relative server, as
   * specs of self-hosted products declare, matches any host, as does one whose host is only
   * variables without an `enum`, such as `https://{host}`.
   */
  readonly namesHost: (method: string, url: URL) => boolean;
  readonly calls: ContractCall[];
  /** With `capture`: how many of the latest calls keep their capture. */
  readonly maxCapturedCalls?: number;
  /** The operations the specs declare, which is what the emulator answers. */
  readonly operations: readonly EmulatorOperation[];
  /** Fixtures and recordings that aren't served because the spec contradicts them. */
  readonly rejectedResponses: readonly RejectedResponse[];
  /** With `invalidSchemas: 'skip'`, the operations left out, as their schemas are broken. */
  readonly invalidOperations: readonly InvalidSchemaFailure[];
  /**
   * Fixtures set while the emulator runs, e.g. for a test or an agent to pick a scenario. They
   * take precedence over `fixtures`, are checked against the spec when set (an undeclared error
   * status, such as a 429, is allowed), and are dropped by `reset()`.
   */
  readonly runtimeFixtures: {
    /** Checks fixtures without setting them; `apply` sets them when none is rejected. */
    readonly prepare: (fixtures: readonly ResponseFixture[]) => PreparedFixtures;
    /** Replaces the runtime fixtures of the operations they name; sets none if one is rejected. */
    readonly set: (fixtures: readonly ResponseFixture[]) => readonly RejectedResponse[];
    readonly list: () => readonly ResponseFixture[];
    /** Drops the runtime fixtures of the OpenAPI operation with this `id`, or all of them. */
    readonly clear: (options?: { readonly id?: string; readonly source?: string }) => void;
  };
  /** Describes an OpenAPI operation by its `id`, as `operations` lists it, to write a fixture. */
  readonly describeOperation: (
    id: string,
    options?: { readonly source?: string }
  ) => OperationDescription | undefined;
  /**
   * Empties `calls`, the responder state and the runtime fixtures, e.g. between tests; `calls`
   * keeps its identity.
   */
  readonly reset: () => void;
}

const JSON_HEADERS = { 'content-type': 'application/json' };

const toQuery = (params: URLSearchParams): Record<string, string | string[]> => {
  const query: Record<string, string | string[]> = {};
  for (const key of new Set(params.keys())) {
    const values = params.getAll(key);
    query[key] = values.length === 1 ? values[0] : values;
  }
  return query;
};

const toContractRequest = async (request: Request): Promise<ContractRequest> => {
  const url = new URL(request.url);
  const headers: Record<string, string> = Object.fromEntries(request.headers);
  // Read unconditionally: fetch polyfills such as whatwg-fetch (Kibana's jsdom preset) leave
  // `request.body` undefined even when the request has one.
  const text = await request.text();
  let body: unknown = text || undefined;
  let bodyError: string | undefined;
  if (text) {
    headers['content-length'] ??= String(Buffer.byteLength(text));
    // NDJSON and JSON text sequences are several documents, so they stay text.
    if (isJsonMediaType(headers['content-type'])) {
      try {
        body = JSON.parse(text);
      } catch (error) {
        bodyError = error instanceof Error ? error.message : String(error);
      }
    }
  }
  return {
    method: request.method.toLowerCase(),
    url,
    query: toQuery(url.searchParams),
    headers,
    body,
    ...(bodyError === undefined ? {} : { bodyError }),
  };
};

const isSpecList = (specs: EmulatorOptions['specs']): specs is readonly EmulatorSpec[] =>
  Array.isArray(specs);

const toNamedSpecs = (
  specs: EmulatorOptions['specs']
): Array<readonly [string | undefined, EmulatorSpec]> =>
  isSpecList(specs) ? specs.map((spec) => [undefined, spec] as const) : Object.entries(specs);

// Loading copies and normalizes the document, which takes seconds and gigabytes for specs such
// as Microsoft Graph, so mocks created from the same document share its operations.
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

// Created once per document, so that mocks created from it share the service.
const awsJsonServiceByDocument = new WeakMap<OpenApiDocument, AwsJsonService>();

const toAwsJsonService = (document: OpenApiDocument): AwsJsonService => {
  const service = awsJsonServiceByDocument.get(document) ?? createAwsJsonService(document);
  awsJsonServiceByDocument.set(document, service);
  return service;
};

/** The OpenAPI document a spec is served from, if it isn't served by a protocol of its own. */
const toDocument = (spec: EmulatorSpec): OpenApiDocument | undefined => {
  if (isGraphQLSpec(spec) || isMcpSpec(spec)) {
    return undefined;
  }
  return spec;
};

const loadSpecs = (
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
const loadAwsJsonServices = (specs: EmulatorOptions['specs']): AwsJsonService[] =>
  toNamedSpecs(specs).flatMap(([, spec]) => {
    const document = toDocument(spec);
    return document && isAwsJsonDocument(document) ? [toAwsJsonService(document)] : [];
  });

const loadProtocols = (
  specs: EmulatorOptions['specs'],
  responses: readonly NamedResponse[]
): LoadedProtocol[] =>
  toNamedSpecs(specs).flatMap(([source, spec]): LoadedProtocol[] => {
    const options = { source, responses };
    return isGraphQLSpec(spec)
      ? [{ source, protocol: 'graphql', instance: createGraphQLProtocol(spec, options) }]
      : isMcpSpec(spec)
        ? [{ source, protocol: 'mcp', instance: createMcpProtocol(spec, options) }]
        : [];
  });

const toProtocolEndpoints = (loaded: readonly LoadedProtocol[]): Map<string, ContractProtocol> =>
  new Map(
    loaded.flatMap(({ instance }) =>
      instance.endpoints.map((endpoint) => [endpoint, instance] as const)
    )
  );

const toOperationRef = ({ method, path, spec: { source } }: ContractOperation): OperationRef => ({
  method,
  path,
  ...(source === undefined ? {} : { source }),
});

// HTTP sends no body with these, though specs such as Jira's declare content for 204 responses.
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);

/** The response as sent: without a body for statuses that can't have one. */
const withoutNullBody = (response: ContractResponse): ContractResponse =>
  NULL_BODY_STATUSES.has(response.statusCode) ? { ...response, body: undefined } : response;

/** Keeps a call the mock recorded while answering one request. */
type RecordCall = (call: ContractCall) => void;

// JSON bodies are serialized whatever their value, so a JSON string or `null` stays JSON.
const isJsonContent = (headers: ContractResponse['headers'] = {}): boolean =>
  Object.entries(headers).some(
    ([name, value]) => name.toLowerCase() === 'content-type' && isJsonMediaType(value)
  );

// The token call each response answers, which its URL doesn't tell apart from an overlapping one's.
const tokenCalls = new WeakMap<Response, ContractCall>();

/** The call to a token or authorization URL that an emulator's response answers, if it was one. */
export const tokenCallOf = (response: Response): ContractCall | undefined =>
  tokenCalls.get(response);

const toResponse = ({ statusCode, headers, body }: ContractResponse): Response => {
  const payload =
    body === undefined || NULL_BODY_STATUSES.has(statusCode)
      ? null
      : isJsonContent(headers)
        ? JSON.stringify(body)
        : body === null
          ? null
          : typeof body === 'string'
            ? body
            : JSON.stringify(body);
  return new Response(payload, { status: statusCode, headers: { ...headers } });
};

/**
 * Creates a `fetch` that answers requests in-process from a vendor spec. Unmatched requests
 * get 404, requests without the credentials the operation requires get 401, and requests that
 * break the spec get 422 listing the violations; every request is recorded in `calls`. The
 * token URLs of the specs' OAuth 2 flows and of `oauth` issue stub tokens, GraphQL and MCP specs
 * answer at their endpoints, and documents of AWS JSON RPC services answer at their regional
 * hosts.
 * Axios clients can use it with `{ adapter: 'fetch', env: { fetch } }`.
 */
export const createEmulatorFetch = ({
  specs,
  fixtures,
  recordings,
  pagination,
  collectionSize,
  respond,
  sampling = 'typical',
  checkScopes = false,
  onCall,
  capture,
  preferredOperations = [],
  invalidSchemas = 'throw',
  oauth = {},
}: EmulatorOptions): Emulator => {
  const captureOptions = capture === true ? {} : capture || undefined;
  if (captureOptions) {
    checkCaptureOptions(captureOptions);
  }
  const maxCapturedCalls =
    captureOptions && (captureOptions.maxCalls ?? DEFAULT_MAX_CAPTURED_CALLS);
  const {
    operations,
    broken: brokenOperations,
    invalid: invalidOperations,
  } = loadSpecs(specs, invalidSchemas);
  // The spec's API key parameters are redacted too, whatever their name.
  const captureExchange =
    captureOptions && createCaptureExchange(captureOptions, toCredentialNames(operations));
  const namedResponses = collectNamedResponses(fixtures, recordings);
  const loadedProtocols = loadProtocols(specs, namedResponses);
  const protocols = toProtocolEndpoints(loadedProtocols);
  const tokenEndpoints = findTokenEndpoints(operations);
  const isAuthorizationUrl = findAuthorizationEndpoints(operations);
  const listedTokenEndpoints = listTokenEndpoints(oauth.tokenUrls ?? []);
  const isListedAuthorizationUrl = listAuthorizationEndpoints(oauth.authorizationUrls ?? []);
  const unlistedGrants = toGrantMap(oauth.unlisted?.grants ?? []);
  const isOAuthUrl = (method: string, url: URL, specTokenEndpoints: TokenEndpoints) =>
    specTokenEndpoints(url) !== undefined ||
    listedTokenEndpoints(url) !== undefined ||
    (method.toLowerCase() === 'get' && isListedAuthorizationUrl(url));
  const engine = createResponseEngine(operations, {
    fixtures,
    recordings,
    fallback: sampling === 'boundary' ? sampleBoundaryResponse : sampleResponse,
  });
  // Paging applies to the default chain, so a responder that defers to `next()` pages too.
  const defaultChain = withPagination(
    operations,
    {
      pagination,
      collectionSize,
      recordedExchanges: engine.recordedExchanges,
      servedFrom: engine.servedFrom,
    },
    engine.respond
  );
  const preferred = new Set(
    preferredOperations.map(
      ({ source, method, path }) => `${source ?? ''} ${method.toLowerCase()} ${path}`
    )
  );
  const contract = createOpenApiAdapter(operations, respond ?? defaultChain, {
    securityOptions: { checkScopes: checkScopes !== false },
    matcherOptions: {
      isPreferred: ({ spec: { source }, method, path }) =>
        preferred.has(`${source ?? ''} ${method} ${path}`),
    },
    broken: brokenOperations,
  });
  const awsJsonServices = loadAwsJsonServices(specs);
  const state = new Map<unknown, unknown>();
  // The contexts whose responder deferred to the default chain, for `responseSource`.
  const deferred = new WeakSet<ResponderContext>();
  const contextFor = (operation: ContractOperation, request: ContractRequest) => {
    const context: ResponderContext = {
      state,
      // A copy, as fixtures and recordings are one object shared by every request.
      next: async () => {
        deferred.add(context);
        // A copy, as fixtures and recordings are one object shared by every request.
        return structuredClone(await defaultChain(operation, request, context));
      },
    };
    return context;
  };
  const calls: ContractCall[] = [];
  const captureWindow =
    maxCapturedCalls === undefined ? undefined : createCaptureWindow(calls, maxCapturedCalls);

  const rejectAsJson = (
    rejection: AwsJsonRejection,
    violations: readonly Violation[],
    name: string,
    challenge?: string
  ): ContractResponse => ({
    // A token without the scopes an operation needs is forbidden, not unauthenticated.
    statusCode: challenge ? 403 : rejection === 'unauthenticated' ? 401 : 422,
    headers: challenge ? { ...JSON_HEADERS, 'www-authenticate': challenge } : JSON_HEADERS,
    body: { operation: name, violations },
  });

  // Authenticates and validates a routed request, answers it and checks the answer, recording
  // the call under the request's description.
  const serveOperation = async (
    routed: OperationMatch,
    request: ContractRequest,
    description: string,
    reject: (
      rejection: AwsJsonRejection,
      violations: readonly Violation[],
      name: string,
      challenge?: string
    ) => ContractResponse,
    record: RecordCall
  ): Promise<ContractResponse> => {
    const { operation } = routed;
    const name = operation.id;
    const matched = toOperationRef(operation);
    const checked = contract.authenticate(routed, request);
    // Reported scope shortfalls don't stop the request, so the rest of it is still checked.
    const reportScopes = checkScopes === 'report';
    const authViolations = reportScopes
      ? checked.filter(({ code }) => code !== 'insufficient_scope')
      : checked;
    const scopeViolations = reportScopes
      ? checked.filter(({ code }) => code === 'insufficient_scope')
      : [];
    const scopeReport = scopeViolations.length > 0 ? { scopeViolations } : {};
    const requestViolations =
      authViolations.length > 0 ? authViolations : contract.validateRequest(routed, request);
    if (requestViolations.length > 0) {
      const challenge = authViolations.some(({ code }) => code === 'insufficient_scope')
        ? insufficientScopeChallenge(operation, request)
        : undefined;
      const response = reject(
        authViolations.length > 0 ? 'unauthenticated' : 'invalid',
        requestViolations,
        name,
        challenge
      );
      record({
        request: description,
        operation: name,
        matched,
        status: response.statusCode,
        requestViolations,
        responseViolations: [],
        ...scopeReport,
      });
      return response;
    }

    const routedRequest = { ...request, pathParameters: routed.pathParameters };
    const context = contextFor(operation, routedRequest);
    const response = await contract.respond(operation, routedRequest, context);
    const responseViolations = contract.validateResponse(operation, response);
    record({
      request: description,
      operation: name,
      matched,
      responseSource:
        respond && !deferred.has(context)
          ? 'responder'
          : (engine.servedFrom(operation, routedRequest) ?? 'generated'),
      status: response.statusCode,
      requestViolations,
      responseViolations,
      ...scopeReport,
    });
    // HEAD responses carry the headers of a GET, without its body.
    return request.method === 'head'
      ? { ...response, body: undefined }
      : serializeXmlBody(operation, response);
  };

  // AWS JSON RPC services answer every request to their hosts: `POST /` with the operation in
  // `X-Amz-Target`, served as the operation at `POST /<Operation>` of the service's document.
  const serveAwsJson = async (
    service: AwsJsonService,
    request: ContractRequest,
    description: string,
    record: RecordCall
  ): Promise<ContractResponse> => {
    const target = service.route(request);
    if ('response' in target) {
      record({
        request: description,
        status: target.response.statusCode,
        requestViolations: target.violations,
        responseViolations: [],
      });
      return target.response;
    }
    const routed = contract.route(target.request);
    if (!('operation' in routed)) {
      // Only when another spec's operations shadow the service's, which the specs should avoid.
      record({
        request: description,
        status: routed.status,
        requestViolations: [],
        responseViolations: [],
      });
      const detail = `${description}: ${target.operation}: ${routed.message}`;
      return {
        statusCode: routed.status,
        headers: JSON_HEADERS,
        body: { title: 'No matching operation', detail },
      };
    }
    return service.toResponse(
      await serveOperation(
        routed,
        target.request,
        description,
        (rejection, violations) => service.reject(rejection, violations),
        record
      )
    );
  };

  const handle = async (
    request: ContractRequest,
    record: RecordCall
  ): Promise<ContractResponse> => {
    const description = `${request.method.toUpperCase()} ${request.url.origin}${
      request.url.pathname
    }`;
    const awsJson = awsJsonServices.find((service) => service.matches(request.url));
    if (awsJson) {
      return serveAwsJson(awsJson, request, description, record);
    }
    const protocol = protocols.get(toEndpoint(request.url));
    if (protocol) {
      const {
        response,
        operations: called,
        messages = [],
        skipped,
        requestViolations,
        responseViolations = [],
      } = await protocol.handle(request);
      const base = {
        request: description,
        status: response.statusCode,
        requestViolations,
        responseViolations,
      };
      if (called.length === 0 && messages.length === 0) {
        record({
          ...base,
          ...(skipped === undefined
            ? {}
            : {
                ...(skipped.source === undefined ? {} : { source: skipped.source }),
                readOnly: skipped.readOnly,
                ...(skipped.namedTypes === undefined ? {} : { namedTypes: skipped.namedTypes }),
                ...(skipped.namedRootFields === undefined
                  ? {}
                  : { namedRootFields: skipped.namedRootFields }),
              }),
        });
      }
      for (const message of messages) {
        record({ ...base, operation: message, protocolMessage: true });
      }
      for (const { name, source, readOnly, namedTypes, namedRootFields } of called) {
        const matched = { name, ...(source === undefined ? {} : { source }) };
        record({
          ...base,
          operation: name,
          matched,
          readOnly,
          ...(namedTypes === undefined ? {} : { namedTypes }),
          ...(namedRootFields === undefined ? {} : { namedRootFields }),
        });
      }
      return response;
    }
    const routed = contract.route(request);
    const unrouted = !('operation' in routed);
    // The connector's own OAuth URLs are what its auth layer calls, whatever operation a spec has
    // there; user-entered ones are only known by how the request reads. A user can enter a token
    // URL the spec declares, as Okta's org URL is, so its unlisted grants are answered there too.
    const specGrants = unrouted ? tokenEndpoints(request.url) : undefined;
    const grants =
      listedTokenEndpoints(request.url) ??
      (specGrants ? new Map([...specGrants, ...unlistedGrants]) : undefined) ??
      (unrouted && unlistedGrants.size > 0 && readsAsTokenRequest(request)
        ? unlistedGrants
        : undefined);
    const authorizationRequest =
      request.method === 'get' &&
      (isListedAuthorizationUrl(request.url) ||
        (unrouted &&
          (isAuthorizationUrl(request.url) ||
            (oauth.unlisted?.authorization === true && readsAsAuthorizationRequest(request)))));
    if (authorizationRequest) {
      const { response, violations } = respondToAuthorizationRequest(request);
      record({
        request: description,
        operation: 'OAuth authorization',
        token: true,
        status: response.statusCode,
        requestViolations: violations,
        responseViolations: [],
      });
      return response;
    }
    if (grants) {
      const { response, violations, accessTokenPath } = respondToTokenRequest(grants, request);
      record({
        request: description,
        operation: 'OAuth token',
        token: true,
        ...(accessTokenPath === undefined ? {} : { accessTokenPath }),
        status: response.statusCode,
        requestViolations: violations,
        responseViolations: [],
      });
      return response;
    }
    if (unrouted) {
      record({
        request: description,
        status: routed.status,
        requestViolations: [],
        responseViolations: [],
      });
      const body = { title: 'No matching operation', detail: `${description}: ${routed.message}` };
      return { statusCode: routed.status, headers: JSON_HEADERS, body };
    }

    return serveOperation(routed, request, description, rejectAsJson, record);
  };

  const findById = (id: string, source?: string) =>
    operations.filter(
      (operation) =>
        operation.id === id && (source === undefined || operation.spec.source === source)
    );

  const keep = (
    recorded: readonly ContractCall[],
    input: RequestInfo | URL,
    captured?: CapturedExchange
  ) => {
    for (const call of recorded) {
      const kept = captured ? { ...call, captured } : call;
      calls.push(kept);
      if (captured) {
        captureWindow?.add(calls.length - 1);
      }
      onCall?.(kept, input);
    }
  };

  // Calls are kept once the request is answered, so they can carry the exchange's capture; a
  // request that throws keeps what it recorded, without one.
  const mockFetch: typeof fetch = async (input, init) => {
    const request = await toContractRequest(new Request(input, init));
    const recorded: ContractCall[] = [];
    let response: ContractResponse | undefined;
    try {
      response = await handle(request, (call) => recorded.push(call));
      const answer = toResponse(response);
      const tokenCall = recorded.find(({ token }) => token);
      if (tokenCall) {
        tokenCalls.set(answer, tokenCall);
      }
      return answer;
    } finally {
      keep(recorded, input, response && captureExchange?.(request, withoutNullBody(response)));
    }
  };

  const rejectedResponses = [
    ...engine.rejected,
    ...loadedProtocols.flatMap(({ instance }) => instance.rejectedResponses),
    ...rejectUnknownNamedResponses(
      namedResponses,
      loadedProtocols.map(({ source, instance }) => ({ source, operations: instance.answerable }))
    ),
  ];
  // Built on first use, as only combined emulators ask and large specs take time to compile.
  const getWithHosts = once(() => {
    const named = operations.flatMap((operation) => {
      const servers = operation.servers.filter(serverNamesHost);
      return servers.length > 0 ? [{ ...operation, servers }] : [];
    });
    // Token URLs are classified once resolved, as an absolute one names its host whatever the
    // API servers are.
    const tokens = findTokenEndpoints(operations, { include: serverNamesHost });
    const authorization = findAuthorizationEndpoints(operations, { include: serverNamesHost });
    return {
      route: createOperationMatcher(named),
      namesOAuthUrl: (method: string, url: URL) =>
        isOAuthUrl(method, url, tokens) || authorization(url),
    };
  });

  return {
    fetch: mockFetch,
    namesHost: (method, url) => {
      const { route, namesOAuthUrl } = getWithHosts();
      if (
        protocols.has(toEndpoint(url)) ||
        namesOAuthUrl(method, url) ||
        awsJsonServices.some((service) => service.matches(url))
      ) {
        return true;
      }
      const routed = route(method, url);
      return 'operation' in routed || routed.status === 405;
    },
    answers: (method, url) => {
      if (
        protocols.has(toEndpoint(url)) ||
        isOAuthUrl(method, url, tokenEndpoints) ||
        (method.toLowerCase() === 'get' && isAuthorizationUrl(url)) ||
        awsJsonServices.some((service) => service.matches(url))
      ) {
        return true;
      }
      const routed = contract.route({ method: method.toLowerCase(), url, query: {}, headers: {} });
      // A 405 means the path is the spec's, only the method isn't.
      return 'operation' in routed || routed.status === 405;
    },
    calls,
    maxCapturedCalls,
    operations: listOperations(operations, loadedProtocols),
    rejectedResponses,
    invalidOperations,
    runtimeFixtures: {
      prepare: engine.runtime.prepare,
      set: engine.runtime.set,
      list: engine.runtime.list,
      clear: ({ id, source } = {}) =>
        engine.runtime.clear(id === undefined ? undefined : findById(id, source)),
    },
    describeOperation: (id, { source } = {}) => {
      const [operation] = findById(id, source);
      return operation && describeOperation(operation);
    },
    reset: () => {
      calls.length = 0;
      captureWindow?.clear();
      state.clear();
      engine.runtime.clear();
      engine.restartSequences();
    },
  };
};
