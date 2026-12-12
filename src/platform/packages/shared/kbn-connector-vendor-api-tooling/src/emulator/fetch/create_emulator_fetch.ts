/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { once } from 'lodash';
import type { ContractRequest, ContractResponse, ResponderContext } from '../contract/types';
import type { Violation } from '../schema/types';
import { collectNamedResponses, rejectUnknownNamedResponses } from '../engine/named_responses';
import { createResponseEngine } from '../engine/response_engine';
import { withPagination } from '../engine/paginate';
import { sampleBoundaryResponse, sampleResponse } from '../engine/sample_response';
import { toEndpoint } from '../protocols/endpoint';
import type { ContractOperation } from '../contract/operation';
import { serverNamesHost } from '../contract/names_host';
import type { OperationMatch } from '../contract/match_operation';
import { createOperationMatcher } from '../contract/match_operation';
import { createOpenApiAdapter } from '../protocols/openapi/openapi_adapter';
import type { TokenEndpoints } from '../auth/token_urls';
import {
  findAuthorizationEndpoints,
  findTokenEndpoints,
  listAuthorizationEndpoints,
  listTokenEndpoints,
  toGrantMap,
} from '../auth/token_urls';
import {
  readsAsAuthorizationRequest,
  respondToAuthorizationRequest,
} from '../auth/authorization_requests';
import { readsAsTokenRequest, respondToTokenRequest } from '../auth/token_requests';
import { insufficientScopeChallenge } from '../contract/validate_security';
import type { AwsJsonRejection, AwsJsonService } from '../protocols/aws_json/aws_json';
import { serializeXmlBody } from '../contract/xml/serialize_xml_body';
import { describeOperation } from './describe_operation';
import { listOperations } from './list_operations';
import type { CapturedExchange } from './capture_call';
import {
  checkCaptureOptions,
  createCaptureExchange,
  createCaptureWindow,
  DEFAULT_MAX_CAPTURED_CALLS,
  toCredentialNames,
} from './capture_call';
import type { ContractCall, Emulator, EmulatorOptions, RecordCall } from './emulator_types';
import { JSON_HEADERS } from '../contract/json_headers';
import {
  describeRequest,
  noMatchingOperation,
  toContractRequest,
  toResponse,
  withoutNullBody,
} from './http_messages';
import { rememberTokenCall } from './token_calls';
import {
  loadAwsJsonServices,
  loadProtocols,
  loadSpecs,
  toOperationRef,
  toProtocolEndpoints,
} from './load_specs';
import { toProtocolCalls } from './protocol_calls';

/**
 * Creates a `fetch` that answers requests in-process from a vendor spec. Unmatched requests
 * get 404, requests without the credentials the operation requires get 401, and requests that
 * break the spec get 422 listing the violations; every request is recorded in `calls`. The
 * token URLs of the specs' OAuth 2 flows and of `oauth` issue stub tokens, GraphQL, MCP and JSON-
 * RPC specs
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
      return noMatchingOperation(
        routed.status,
        `${description}: ${target.operation}: ${routed.message}`
      );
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
    const description = describeRequest(request.method, request.url);
    const awsJson = awsJsonServices.find((service) => service.matches(request.url));
    if (awsJson) {
      return serveAwsJson(awsJson, request, description, record);
    }
    const protocol = protocols.get(toEndpoint(request.url));
    if (protocol) {
      const exchange = await protocol.handle(request);
      toProtocolCalls(description, exchange).forEach(record);
      return exchange.response;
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
      return noMatchingOperation(routed.status, `${description}: ${routed.message}`);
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
  const emulatorFetch: typeof fetch = async (input, init) => {
    const request = await toContractRequest(new Request(input, init));
    const recorded: ContractCall[] = [];
    let response: ContractResponse | undefined;
    try {
      response = await handle(request, (call) => recorded.push(call));
      const answer = toResponse(response);
      const tokenCall = recorded.find(({ token }) => token);
      if (tokenCall) {
        rememberTokenCall(answer, tokenCall);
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
    fetch: emulatorFetch,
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
