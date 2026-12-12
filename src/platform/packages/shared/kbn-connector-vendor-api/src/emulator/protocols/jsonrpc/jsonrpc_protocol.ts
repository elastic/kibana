/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ContractProtocol, ContractProtocolOptions, ProtocolExchange } from '../types';
import type { ContractRequest, ContractResponse, NamedOperation } from '../../contract/types';
import type { ContractSpec, Violation } from '../../schema/types';
import { selectNamedResponses } from '../../engine/named_responses';
import type { StoredResponse } from '../../engine/stored_responses';
import { sampleSchema } from '../../engine/sample_schema';
import { toEndpoint } from '../endpoint';
import { validateValue } from '../../schema/schema_violations';
import { isRecord } from '../../schema/schema_walk';
import { JSON_HEADERS } from '../../contract/json_headers';
import { getMediaType } from '../../contract/http_fields';
import type { JsonRpcSpec, OpenRpcMethod } from './openrpc';

// JSON-RPC 2.0's error codes.
const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;

type RequestId = string | number | null;

interface Reply {
  readonly jsonrpc: '2.0';
  readonly id: RequestId;
  readonly result?: unknown;
  readonly error?: { readonly code: number; readonly message: string };
}

const errorReply = (id: RequestId, code: number, message: string): Reply => ({
  jsonrpc: '2.0',
  id,
  error: { code, message },
});

const violation = (path: readonly string[], code: string, message: string): Violation => ({
  path,
  code,
  message,
});

const isRequestId = (value: unknown): value is RequestId =>
  typeof value === 'string' || typeof value === 'number' || value === null;

interface IndexedMethod {
  readonly index: number;
  readonly method: OpenRpcMethod;
}

const paramPointer = (index: number, param: number) => `/methods/${index}/params/${param}/schema`;

/**
 * Checks a call's `params` against its method's params: by name, as an object or a list of them,
 * by position, as an array, or as the one param that is the whole value. Servers such as Zabbix's
 * reject params a method doesn't declare, so those are violations too.
 */
const findParamViolations = (
  spec: ContractSpec,
  { index, method }: IndexedMethod,
  params: unknown,
  path: readonly string[]
): Violation[] => {
  const { name, params: declared, paramStructure = 'either' } = method;
  const check = (param: number, value: unknown, at: readonly string[], subject: string) =>
    validateValue(
      { spec },
      { pointer: paramPointer(index, param), schema: declared[param].schema },
      value,
      { path: at, subject, direction: 'request' }
    );
  if (method['x-params-value']) {
    const [only] = declared;
    if (params === undefined) {
      return only?.required ? [violation(path, 'required', `${name} needs params`)] : [];
    }
    return only ? check(0, params, path, `Params of ${name}`) : [];
  }
  const byName = (values: Record<string, unknown>, at: readonly string[]): Violation[] => {
    const names = new Set(declared.map(({ name: param }) => param));
    return [
      ...declared.flatMap(({ name: param, required }, position) =>
        param in values
          ? check(position, values[param], [...at, param], `Param ${param} of ${name}`)
          : required
            ? [violation(at, 'required', `${name} needs the param ${param}`)]
            : []
      ),
      ...Object.keys(values)
        .filter((key) => !names.has(key))
        .map((key) =>
          violation([...at, key], 'undeclared', `${name} declares no param named ${key}`)
        ),
    ];
  };
  if (Array.isArray(params) && method['x-params-list']) {
    return params.flatMap((entry, position) =>
      isRecord(entry)
        ? byName(entry, [...path, String(position)])
        : [violation([...path, String(position)], 'type', `${name} takes a list of objects`)]
    );
  }
  if (Array.isArray(params)) {
    if (paramStructure === 'by-name') {
      return [violation(path, 'type', `${name} takes its params by name, as an object`)];
    }
    return [
      ...params.flatMap((value, position) =>
        position < declared.length
          ? check(
              position,
              value,
              [...path, String(position)],
              `Param ${declared[position].name} of ${name}`
            )
          : [
              violation(
                [...path, String(position)],
                'undeclared',
                `${name} takes ${declared.length} params`
              ),
            ]
      ),
      ...declared
        .slice(params.length)
        .filter(({ required }) => required)
        .map(({ name: param }) => violation(path, 'required', `${name} needs the param ${param}`)),
    ];
  }
  if (params !== undefined && !isRecord(params)) {
    return [violation(path, 'type', `The params of ${name} are neither an object nor an array`)];
  }
  if (params !== undefined && paramStructure === 'by-position') {
    return [violation(path, 'type', `${name} takes its params by position, as an array`)];
  }
  return byName(params ?? {}, path);
};

const checkResult = (
  spec: ContractSpec,
  { index, method }: IndexedMethod,
  value: unknown
): Violation[] =>
  method.result
    ? validateValue(
        { spec },
        { pointer: `/methods/${index}/result/schema`, schema: method.result.schema },
        value,
        { path: ['body', 'result'], subject: `Result of ${method.name}`, direction: 'response' }
      )
    : [];

const notAllowed = (method: string): ProtocolExchange => ({
  response: {
    statusCode: 405,
    headers: { ...JSON_HEADERS, allow: 'POST' },
    body: errorReply(null, INVALID_REQUEST, 'JSON-RPC requests are POSTed'),
  },
  operations: [],
  requestViolations: [
    violation(
      ['method'],
      'transport',
      `JSON-RPC requests are POSTed, not sent with ${method.toUpperCase()}`
    ),
  ],
});

const rejectedRequest = (
  statusCode: number,
  code: number,
  path: readonly string[],
  message: string
): ProtocolExchange => ({
  response: { statusCode, headers: JSON_HEADERS, body: errorReply(null, code, message) },
  operations: [],
  requestViolations: [violation(path, 'transport', message)],
});

// Zabbix asks for application/json-rpc, which other servers don't know, and takes application/json.
const JSON_RPC_MEDIA_TYPES = new Set(['application/json', 'application/json-rpc']);

/**
 * Answers JSON-RPC 2.0 requests, single or batched, at the spec's endpoints. Each request's
 * `method` names one of the OpenRPC document's methods and its `params` are checked against that
 * method's params; unknown methods and invalid params get JSON-RPC errors. Results come from the
 * method's fixture or recording, whose body is the reply's `result`, else are a sample of its
 * result schema. Notifications, which have no `id`, get no reply.
 */
export const createJsonRpcProtocol = (
  { document, endpoints }: JsonRpcSpec,
  { source, responses = [] }: ContractProtocolOptions = {}
): ContractProtocol => {
  const spec: ContractSpec = {
    document: document as unknown as Record<string, unknown>,
    dialect: 'draft-2020-12',
  };
  const methods = new Map<string, IndexedMethod>(
    document.methods.map((method, index) => [method.name, { index, method }])
  );
  const readStoredResult = (name: string, { body }: StoredResponse) => {
    const indexed = methods.get(name);
    return indexed ? checkResult(spec, indexed, body) : [];
  };
  const { served, rejected: rejectedResponses } = selectNamedResponses(responses, {
    source,
    operations: new Set(methods.keys()),
    check: readStoredResult,
    // A stored response is the reply's `result`; JSON-RPC errors aren't stored.
    isError: () => false,
  });
  const at = source === undefined ? {} : { source };
  const operationOf = ({ name, ...method }: OpenRpcMethod): NamedOperation => ({
    name,
    ...at,
    readOnly: method['x-read-only'] === true,
  });

  // Answers one JSON-RPC request object, with the violations it and its answer have.
  const answer = (
    message: unknown,
    path: readonly string[]
  ): {
    reply?: Reply;
    operation?: NamedOperation;
    requestViolations: Violation[];
    responseViolations: Violation[];
  } => {
    const id = isRecord(message) && isRequestId(message.id) ? message.id : null;
    const notification = isRecord(message) && !('id' in message);
    if (
      !isRecord(message) ||
      message.jsonrpc !== '2.0' ||
      typeof message.method !== 'string' ||
      ('id' in message && !isRequestId(message.id))
    ) {
      const text =
        'The request is not a JSON-RPC 2.0 request: { jsonrpc: "2.0", method, params, id }';
      return {
        reply: errorReply(id, INVALID_REQUEST, text),
        requestViolations: [violation(path, 'request', text)],
        responseViolations: [],
      };
    }
    const indexed = methods.get(message.method);
    if (!indexed) {
      const text = `The API has no method named ${message.method}`;
      return {
        reply: notification ? undefined : errorReply(id, METHOD_NOT_FOUND, text),
        requestViolations: [violation([...path, 'method'], 'method', text)],
        responseViolations: [],
      };
    }
    const operation = operationOf(indexed.method);
    const found = findParamViolations(spec, indexed, message.params, [...path, 'params']);
    if (found.length > 0) {
      const text = found.map(({ message: reason }) => reason).join('; ');
      return {
        reply: notification ? undefined : errorReply(id, INVALID_PARAMS, text),
        operation,
        requestViolations: found,
        responseViolations: [],
      };
    }
    const stored = served.get(indexed.method.name);
    const { result } = indexed.method;
    const value = stored
      ? stored.response.body
      : result
        ? sampleSchema(result.schema, spec.document, {
            pointer: `/methods/${indexed.index}/result/schema`,
          })
        : null;
    // Only samples and fixtures can break the spec here; recordings that do aren't served.
    const broken = checkResult(spec, indexed, value);
    return {
      reply: notification
        ? undefined
        : value === undefined
          ? errorReply(id, INTERNAL_ERROR, `${indexed.method.name} has no result to answer with`)
          : { jsonrpc: '2.0', id, result: value },
      operation,
      requestViolations: [],
      responseViolations: broken,
    };
  };

  return {
    endpoints: endpoints.map((endpoint) => toEndpoint(new URL(endpoint))),
    operations: document.methods.map(operationOf),
    answerable: new Set(methods.keys()),
    rejectedResponses,
    handle: async (request: ContractRequest): Promise<ProtocolExchange> => {
      if (request.method !== 'post') {
        return notAllowed(request.method);
      }
      const mediaType = getMediaType(request.headers['content-type']);
      if (!JSON_RPC_MEDIA_TYPES.has(mediaType)) {
        return rejectedRequest(
          415,
          PARSE_ERROR,
          ['headers', 'content-type'],
          'The Content-Type must be application/json'
        );
      }
      const { body } = request;
      if (typeof body === 'string' || body === undefined) {
        return rejectedRequest(400, PARSE_ERROR, ['body'], 'The body is not JSON');
      }
      const batch = Array.isArray(body);
      if (batch && body.length === 0) {
        return rejectedRequest(400, INVALID_REQUEST, ['body'], 'The batch is empty');
      }
      const answers = (batch ? body : [body]).map((message, position) =>
        answer(message, batch ? ['body', String(position)] : ['body'])
      );
      const replies = answers.flatMap(({ reply }) => (reply ? [reply] : []));
      const response: ContractResponse =
        replies.length === 0
          ? { statusCode: 204 }
          : { statusCode: 200, headers: JSON_HEADERS, body: batch ? replies : replies[0] };
      return {
        response,
        operations: answers.flatMap(({ operation }) => (operation ? [operation] : [])),
        requestViolations: answers.flatMap(({ requestViolations }) => requestViolations),
        responseViolations: answers.flatMap(({ responseViolations }) => responseViolations),
      };
    },
  };
};
