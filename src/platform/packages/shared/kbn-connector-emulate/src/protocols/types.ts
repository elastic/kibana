/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  ContractRequest,
  ContractResponse,
  NamedOperation,
  Responder,
} from '../contract/types';
import type { OperationMatch, OperationMismatch } from '../contract/match_operation';
import type { ContractOperation } from '../contract/operation';
import type { NamedResponse } from '../engine/named_responses';
import type { RejectedResponse } from '../engine/response_engine';
import type { Violation } from '../schema/types';

export type RouteResult = OperationMatch | OperationMismatch;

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

/** The steps the emulator runs for every request, implemented once per spec format. */
export interface ContractAdapter {
  route(request: ContractRequest): RouteResult;
  /** Violations when the request lacks the credentials the operation requires. */
  authenticate(match: OperationMatch, request: ContractRequest): Violation[];
  validateRequest(match: OperationMatch, request: ContractRequest): Violation[];
  respond: Responder;
  validateResponse(operation: ContractOperation, response: ContractResponse): Violation[];
}
