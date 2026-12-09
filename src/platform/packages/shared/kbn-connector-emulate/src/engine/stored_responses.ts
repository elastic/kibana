/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ContractResponse, NamedOperationRef } from '../contract/types';
import type { Violation } from '../schema/types';
import type { ContractOperation } from '../contract/operation';
import type { RequestMatcher } from './request_match';
import { JSON_HEADERS } from '../contract/json_headers';
import { getHeader } from '../contract/http_fields';

/**
 * Identifies an operation by method and path template, e.g. `GET /repos/{owner}/{repo}`. With
 * named specs, `source` restricts it to one of them; without, it names the operation in every spec.
 */
export interface OperationRef {
  readonly method: string;
  readonly path: string;
  readonly source?: string;
}

export interface StoredResponse {
  readonly status: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: unknown;
}

interface ResponseFixtureBase {
  readonly operation: OperationRef | NamedOperationRef;
  /**
   * For emulators combined by `combineEmulators`, the connector whose emulator the fixture is
   * for; other emulators ignore it.
   */
  readonly connector?: string;
  /**
   * For OpenAPI operations, the requests the fixture answers, e.g. `{ path: { id: '42' } }`;
   * without it, every request the operation's other fixtures don't match.
   */
  readonly when?: RequestMatcher;
}

/**
 * A hand-written response for an operation. Operations of protocols such as GraphQL and MCP are
 * named, e.g. `{ name: 'query boards' }`. An OpenAPI operation's fixture can give `responses`
 * instead, served in turn to the requests it answers, the last one repeating, for handlers that
 * poll until a job finishes. `reset()` starts each sequence again.
 */
export type ResponseFixture = ResponseFixtureBase &
  (
    | { readonly response: StoredResponse; readonly responses?: undefined }
    | { readonly responses: readonly StoredResponse[]; readonly response?: undefined }
  );

/** A fixture's responses: its sequence, or its one response. */
export const fixtureResponses = (fixture: ResponseFixture): readonly StoredResponse[] =>
  fixture.responses ?? [fixture.response];

/** A request/response pair captured from the real vendor API. */
export interface RecordedExchange {
  readonly operation: OperationRef | NamedOperationRef;
  readonly request?: {
    /** The decoded path parameters, which recordings of one operation differ by. */
    readonly pathParameters?: Readonly<Record<string, string>>;
    readonly query?: Readonly<Record<string, string | string[]>>;
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: unknown;
  };
  readonly response: StoredResponse;
}

export interface Recording {
  readonly recordedAt?: string;
  readonly exchanges: readonly RecordedExchange[];
}

/** A fixture or recording the emulator doesn't serve, because the spec contradicts it. */
export interface RejectedResponse {
  readonly source: 'fixture' | 'recording';
  /** `METHOD /path`, or the operation's name, as the fixture or recording names it. */
  readonly operation: string;
  /** With named specs, the spec that contradicts it. */
  readonly spec?: string;
  readonly violations: readonly Violation[];
  /** Set by `combineEmulators`: the connector whose fixture or recording it is. */
  readonly connector?: string;
}

/** Builds a `RejectedResponse`, leaving `spec` out when the fixture or recording names none. */
export const rejectedResponse = (
  source: RejectedResponse['source'],
  operation: string,
  violations: readonly Violation[],
  spec?: string
): RejectedResponse => ({ source, operation, ...(spec === undefined ? {} : { spec }), violations });

/** Where an answer came from, when not from the fallback. */
export type ResponseOrigin = RejectedResponse['source'] | 'runtime-fixture';

export const isNamedOperationRef = (
  ref: OperationRef | NamedOperationRef
): ref is NamedOperationRef => 'name' in ref;

export const isSuccessStatus = (status: number): boolean => status >= 200 && status < 300;

/** Formats an operation reference as `METHOD /path`, the key fixtures and recordings match on. */
export const toOperationKey = ({ method, path }: OperationRef): string =>
  `${method.toUpperCase()} ${path}`;

/** Returns a lookup of the operations an `OperationRef` names. */
export const createOperationIndex = (
  operations: readonly ContractOperation[]
): ((ref: OperationRef) => readonly ContractOperation[]) => {
  const byKey = new Map<string, ContractOperation[]>();
  for (const operation of operations) {
    const key = toOperationKey(operation);
    byKey.set(key, [...(byKey.get(key) ?? []), operation]);
  }
  return (ref) =>
    (byKey.get(toOperationKey(ref)) ?? []).filter(
      ({ spec }) => ref.source === undefined || spec.source === ref.source
    );
};

export const toContractResponse = ({
  status,
  headers = {},
  body,
}: StoredResponse): ContractResponse => {
  const hasContentType = getHeader(headers, 'content-type') !== undefined;
  // Stored bodies that aren't text are JSON, which is how the emulator serializes them.
  return {
    statusCode: status,
    headers:
      hasContentType || body === undefined || typeof body === 'string'
        ? headers
        : { ...headers, ...JSON_HEADERS },
    body,
  };
};

export const NOT_IN_SPEC: Violation = {
  path: [],
  code: 'operation',
  message: 'The spec has no such operation',
};

const EMPTY_SEQUENCE: Violation = {
  path: ['responses'],
  code: 'responses',
  message: 'A response sequence needs at least one response',
};

const unknownPathParameters = (operation: ContractOperation, when?: RequestMatcher): Violation[] =>
  Object.keys(when?.path ?? {})
    .filter((name) => !operation.parameters.some((p) => p.in === 'path' && p.name === name))
    .map((name) => ({
      path: ['when', 'path', name],
      code: 'when',
      message: `The operation has no path parameter ${name}`,
    }));

/**
 * Why a fixture can't answer an OpenAPI operation: an empty sequence, or a `when` naming a path
 * parameter the operation lacks.
 */
export const fixtureViolations = (
  operation: ContractOperation,
  fixture: ResponseFixture
): Violation[] => [
  ...(fixtureResponses(fixture).length === 0 ? [EMPTY_SEQUENCE] : []),
  ...unknownPathParameters(operation, fixture.when),
];
