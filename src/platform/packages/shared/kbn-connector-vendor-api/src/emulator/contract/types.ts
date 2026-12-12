/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ContractOperation } from './operation';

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

/** Produces the emulator's answer to a valid request. */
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
