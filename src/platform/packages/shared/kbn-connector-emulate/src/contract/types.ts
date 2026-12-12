/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { NamedResponse } from '../engine/named_responses';
import type { RejectedResponse } from '../engine/response_engine';
import type { OperationMatch, OperationMismatch } from '../openapi/match_operation';
import type { ContractOperation, Violation } from '../openapi/types';

export type { Violation };

/** A request as a connector sent it. Header names are lowercase. */
export interface ContractRequest {
  readonly method: string;
  readonly url: URL;
  readonly query: Readonly<Record<string, string | string[]>>;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: unknown;
  /** Why a body sent as JSON didn't parse; `body` is then its raw text. */
  readonly bodyError?: string;
  /** Set once the request is routed to an OpenAPI operation, decoded. */
  readonly pathParameters?: Readonly<Record<string, string>>;
}

export interface ContractResponse {
  readonly statusCode: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: unknown;
}

export type RouteResult = OperationMatch | OperationMismatch;

export interface ResponderContext {
  /**
   * State kept for the emulator's run, until `reset()`. A responder keeps its entries under keys
   * of its own, such as a symbol, so several responders can share it.
   */
  readonly state: Map<unknown, unknown>;
  /**
   * The default chain's answer: the operation's fixture, else its first conforming recording,
   * else an example or a sample of its schema, paged for paginated operations. Each call gets
   * its own copy, which the responder is free to change.
   */
  readonly next: () => Promise<ContractResponse>;
}

/** Produces the mock's answer to a valid request. */
export type Responder = (
  operation: ContractOperation,
  request: ContractRequest,
  context: ResponderContext
) => ContractResponse | Promise<ContractResponse>;

/**
 * A vendor operation that has no method and path of its own, because a protocol sends every
 * call to one endpoint, such as a GraphQL root field (`query boards`).
 */
export interface NamedOperationRef {
  readonly name: string;
  readonly source?: string;
}

/** An operation a protocol request called, and whether it only reads vendor state. */
export interface NamedOperation extends NamedOperationRef {
  readonly readOnly: boolean;
  /** The types a GraphQL request names, in fragments and variables, which it needs to validate. */
  readonly namedTypes?: readonly string[];
  /**
   * The root fields a GraphQL request's document mentions, as in `query boards`, including those
   * in other operations or behind `@skip`. Validation checks the whole document, so needs them all.
   */
  readonly namedRootFields?: readonly string[];
}

export interface ProtocolExchange {
  readonly response: ContractResponse;
  /** The operations the request called; GraphQL requests can call several root fields. */
  readonly operations: readonly NamedOperation[];
  /**
   * Set when the request is valid yet executes no operation, such as GraphQL root fields that all
   * sit behind `@skip`: what the request would have called, for what it depends on and reads.
   */
  readonly skipped?: NamedOperation;
  /** Protocol messages that call no vendor operation, such as MCP's `initialize`. */
  readonly messages?: readonly string[];
  readonly requestViolations: readonly Violation[];
  /** Where a served fixture or recording breaks the spec. */
  readonly responseViolations?: readonly Violation[];
}

export interface ContractProtocolOptions {
  /** The spec's name, for named specs. */
  readonly source?: string;
  /** Fixtures and recordings of named operations, preferred to sampled responses. */
  readonly responses?: readonly NamedResponse[];
}

/** Answers the requests to the endpoints of a spec whose operations aren't HTTP routes. */
export interface ContractProtocol {
  /** The `origin` and `pathname` of each URL it answers, without a trailing slash. */
  readonly endpoints: readonly string[];
  /** Every operation the spec declares, named as `ProtocolExchange.operations` names them. */
  readonly operations: readonly NamedOperation[];
  /** The operations a fixture or recording can answer, such as `query boards`, by name. */
  readonly answerable: ReadonlySet<string>;
  /** Recordings that aren't served because the spec contradicts them. */
  readonly rejectedResponses: readonly RejectedResponse[];
  handle(request: ContractRequest): Promise<ProtocolExchange>;
}

/** The steps the mock runs for every request, implemented once per spec format. */
export interface ContractAdapter {
  route(request: ContractRequest): RouteResult;
  /** Violations when the request lacks the credentials the operation requires. */
  authenticate(match: OperationMatch, request: ContractRequest): Violation[];
  validateRequest(match: OperationMatch, request: ContractRequest): Violation[];
  respond: Responder;
  validateResponse(operation: ContractOperation, response: ContractResponse): Violation[];
}
