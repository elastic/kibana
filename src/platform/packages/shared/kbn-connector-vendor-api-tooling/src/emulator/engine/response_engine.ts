/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ContractRequest, ContractResponse, Responder } from '../contract/types';
import type { Violation } from '../schema/types';
import type { ContractOperation } from '../contract/operation';
import { validateResponse } from '../contract/validate_response';
import type { RequestMatcher } from './request_match';
import type { Candidate } from './candidates';
import { bestMatch, selectCandidate, toCandidate } from './candidates';
import type { RuntimeFixtures } from './runtime_fixtures';
import { createRuntimeFixtures } from './runtime_fixtures';
import type {
  OperationRef,
  RecordedExchange,
  Recording,
  RejectedResponse,
  ResponseFixture,
  ResponseOrigin,
} from './stored_responses';
import {
  createOperationIndex,
  fixtureResponses,
  fixtureViolations,
  isNamedOperationRef,
  isSuccessStatus,
  NOT_IN_SPEC,
  rejectedResponse,
  toContractResponse,
} from './stored_responses';
import { toOperationKey } from '../contract/operation_schemas';

interface ResponseEngineOptions {
  readonly fixtures?: readonly ResponseFixture[];
  readonly recordings?: readonly Recording[];
  /** Answers operations without a fixture or a conforming recording. */
  readonly fallback: Responder;
}

export interface ResponseEngine {
  readonly respond: Responder;
  /** Where a request's answer comes from; undefined for the fallback. */
  readonly servedFrom: (
    operation: ContractOperation,
    request: ContractRequest
  ) => ResponseOrigin | undefined;
  readonly runtime: RuntimeFixtures;
  readonly rejected: readonly RejectedResponse[];
  /** The recorded success exchanges that conform to the spec, in recording order. */
  readonly recordedExchanges: (operation: ContractOperation) => readonly RecordedExchange[];
  /** Starts every response sequence again from its first response. */
  readonly restartSequences: () => void;
}

const NAMED_SEQUENCE: Violation = {
  path: ['responses'],
  code: 'responses',
  message: 'Response sequences answer OpenAPI operations; name one by method and path',
};

// A recording applies to the request it recorded, except for its headers, which carry
// credentials and client details rather than what the vendor answered.
const toRecordedMatcher = ({ request }: RecordedExchange): RequestMatcher | undefined => {
  const { pathParameters, query, body } = request ?? {};
  const matcher: RequestMatcher = {
    ...(pathParameters && Object.keys(pathParameters).length > 0 ? { path: pathParameters } : {}),
    ...(query && Object.keys(query).length > 0 ? { query } : {}),
    ...(body === undefined ? {} : { body }),
  };
  return Object.keys(matcher).length > 0 ? matcher : undefined;
};

/**
 * Answers each request with, in order of preference: the runtime fixtures (see
 * `RuntimeFixtures`), chosen like fixtures; the most specific fixture whose `when` it
 * matches, else a fixture without `when`; the most specific recording of the same request, else
 * the operation's first recording; or the fallback. Recordings that no longer conform to the spec
 * are drift on the vendor's side, so they are listed in `rejected` instead of being served.
 */
export const createResponseEngine = (
  operations: readonly ContractOperation[],
  { fixtures = [], recordings = [], fallback }: ResponseEngineOptions
): ResponseEngine => {
  const findOperations = createOperationIndex(operations);
  const candidates = new Map<ContractOperation, Candidate[]>();
  const recorded = new Map<ContractOperation, RecordedExchange[]>();
  const rejected: RejectedResponse[] = [];

  // The operations an entry names, or none after rejecting it when the spec has none of them.
  const resolve = (source: RejectedResponse['source'], ref: OperationRef) => {
    const matched = findOperations(ref);
    if (matched.length === 0) {
      rejected.push(rejectedResponse(source, toOperationKey(ref), [NOT_IN_SPEC], ref.source));
    }
    return matched;
  };

  const addCandidate = (operation: ContractOperation, candidate: Candidate) =>
    candidates.set(operation, [...(candidates.get(operation) ?? []), candidate]);

  // Fixtures are deliberate overrides; their violations show up in `calls` when served.
  const addFixture = (fixture: ResponseFixture) => {
    const { operation: ref, when, responses: sequence } = fixture;
    // Protocols such as GraphQL serve their named operations themselves, one response each.
    if (isNamedOperationRef(ref)) {
      if (sequence !== undefined) {
        rejected.push(rejectedResponse('fixture', ref.name, [NAMED_SEQUENCE], ref.source));
      }
      return;
    }
    const responses = fixtureResponses(fixture).map(toContractResponse);
    for (const operation of resolve('fixture', ref)) {
      const violations = fixtureViolations(operation, fixture);
      if (violations.length > 0) {
        rejected.push(
          rejectedResponse('fixture', toOperationKey(ref), violations, operation.spec.source)
        );
      } else {
        addCandidate(operation, toCandidate('fixture', when, responses));
      }
    }
  };

  const addRecording = (exchange: RecordedExchange) => {
    const { operation: ref, response } = exchange;
    if (isNamedOperationRef(ref)) {
      return;
    }
    const contractResponse = toContractResponse(response);
    for (const operation of resolve('recording', ref)) {
      const violations = validateResponse(operation, contractResponse);
      if (violations.length > 0) {
        rejected.push(
          rejectedResponse('recording', toOperationKey(ref), violations, operation.spec.source)
        );
      } else {
        recorded.set(operation, [...(recorded.get(operation) ?? []), exchange]);
        addCandidate(
          operation,
          toCandidate('recording', toRecordedMatcher(exchange), [contractResponse])
        );
      }
    }
  };

  fixtures.forEach(addFixture);
  // Error responses are kept in recordings for tests that ask for them, not served by default.
  recordings
    .flatMap(({ exchanges }) => exchanges)
    .filter(({ response: { status } }) => isSuccessStatus(status))
    .forEach(addRecording);

  const runtimeFixtures = createRuntimeFixtures(findOperations);

  const select = (operation: ContractOperation, request: ContractRequest) => {
    const entries = candidates.get(operation) ?? [];
    const replays = entries.filter(({ origin }) => origin === 'recording');
    return (
      selectCandidate(runtimeFixtures.candidates(operation), request) ??
      selectCandidate(
        entries.filter(({ origin }) => origin === 'fixture'),
        request
      ) ??
      bestMatch(replays, request) ??
      replays[0]
    );
  };

  // How many requests each sequence has answered, so the next one gets the following response.
  // Weak, so replaced runtime fixtures don't keep their counts.
  let answered = new WeakMap<Candidate, number>();

  // The candidate's next response; the last one of a sequence repeats.
  const take = (candidate: Candidate): ContractResponse => {
    const { responses } = candidate;
    if (responses.length === 1) {
      return responses[0];
    }
    const count = answered.get(candidate) ?? 0;
    answered.set(candidate, count + 1);
    return responses[Math.min(count, responses.length - 1)];
  };

  return {
    respond: (operation, request, context) => {
      const candidate = select(operation, request);
      return candidate ? take(candidate) : fallback(operation, request, context);
    },
    servedFrom: (operation, request) => select(operation, request)?.origin,
    runtime: runtimeFixtures.runtime,
    rejected,
    recordedExchanges: (operation) => recorded.get(operation) ?? [],
    restartSequences: () => {
      answered = new WeakMap();
    },
  };
};
