/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Violation } from '../schema/types';
import type { ContractOperation } from '../contract/operation';
import { validateResponse } from '../contract/validate_response';
import type { Candidate } from './candidates';
import { toCandidate } from './candidates';
import type {
  OperationRef,
  RejectedResponse,
  ResponseFixture,
  StoredResponse,
} from './stored_responses';
import {
  fixtureResponses,
  fixtureViolations,
  isNamedOperationRef,
  NOT_IN_SPEC,
  rejectedResponse,
  toContractResponse,
} from './stored_responses';
import { toOperationKey } from '../contract/operation_schemas';

/** Checked runtime fixtures: what was rejected, or how to set them when none was. */
export type PreparedFixtures =
  | { readonly rejected: readonly RejectedResponse[]; readonly apply?: undefined }
  | { readonly rejected?: undefined; readonly apply: () => void };

/** Fixtures set while the emulator runs, which take precedence over the ones it was created with. */
export interface RuntimeFixtures {
  /** Checks the fixtures against the spec without setting them, so a caller can commit later. */
  readonly prepare: (fixtures: readonly ResponseFixture[]) => PreparedFixtures;
  /**
   * Sets the fixtures for the operations they name, replacing the runtime fixtures those
   * operations had. Returns the fixtures it rejects, and then sets none of them.
   */
  readonly set: (fixtures: readonly ResponseFixture[]) => readonly RejectedResponse[];
  /** The runtime fixtures in effect, in the order they were set. */
  readonly list: () => readonly ResponseFixture[];
  /** Drops the runtime fixtures of the given operations, or all of them. */
  readonly clear: (operations?: readonly ContractOperation[]) => void;
}

const NAMED_OPERATION: Violation = {
  path: ['operation'],
  code: 'operation',
  message: 'Runtime fixtures answer OpenAPI operations; name one by method and path',
};

// Answering with any other status would throw when the response is built.
const isResponseStatus = (status: number) => status >= 200 && status <= 599;

// Vendors often leave error statuses such as 429 out of their specs, and still answer with them.
const isUndeclaredError = ({ code }: Violation, { status }: StoredResponse) =>
  code === 'status' && status >= 400;

// Runtime fixtures must conform to the spec, but may answer with an undeclared error status.
const checkResponse = (operation: ContractOperation, response: StoredResponse): Violation[] =>
  isResponseStatus(response.status)
    ? validateResponse(operation, toContractResponse(response)).filter(
        (violation) => !isUndeclaredError(violation, response)
      )
    : [
        {
          path: ['response', 'status'],
          code: 'status',
          message: `A response can't have the status ${response.status}; it must be from 200 to 599`,
        },
      ];

// Places a sequence's violations under the response they belong to.
const atResponse = (
  violations: readonly Violation[],
  index: number,
  isSequence: boolean
): Violation[] =>
  isSequence
    ? violations.map((violation) => ({
        ...violation,
        path: ['responses', String(index), ...violation.path],
      }))
    : [...violations];

/**
 * Keeps the runtime fixtures of each operation, checked against the spec as they are set, and
 * their candidates for the response engine to prefer.
 */
export const createRuntimeFixtures = (
  findOperations: (ref: OperationRef) => readonly ContractOperation[]
): {
  readonly runtime: RuntimeFixtures;
  readonly candidates: (operation: ContractOperation) => readonly Candidate[];
} => {
  const byOperation = new Map<
    ContractOperation,
    { readonly fixtures: readonly ResponseFixture[]; readonly candidates: readonly Candidate[] }
  >();

  const check = (fixture: ResponseFixture) => {
    const { operation: ref } = fixture;
    if (isNamedOperationRef(ref)) {
      return { matched: [], rejected: [rejectedResponse('fixture', ref.name, [NAMED_OPERATION])] };
    }
    const key = toOperationKey(ref);
    const matched = findOperations(ref);
    if (matched.length === 0) {
      return { matched, rejected: [rejectedResponse('fixture', key, [NOT_IN_SPEC], ref.source)] };
    }
    const isSequence = fixture.responses !== undefined;
    const rejected = matched.flatMap((operation) => {
      const violations = [
        ...fixtureViolations(operation, fixture),
        ...fixtureResponses(fixture).flatMap((response, index) =>
          atResponse(checkResponse(operation, response), index, isSequence)
        ),
      ];
      return violations.length === 0
        ? []
        : [rejectedResponse('fixture', key, violations, operation.spec.source)];
    });
    return { matched, rejected };
  };

  const prepare = (entries: readonly ResponseFixture[]): PreparedFixtures => {
    const checked = entries.map((fixture) => ({ fixture, ...check(fixture) }));
    const rejected = checked.flatMap((entry) => entry.rejected);
    if (rejected.length > 0) {
      return { rejected };
    }
    const fixturesOf = new Map<ContractOperation, ResponseFixture[]>();
    for (const { fixture, matched } of checked) {
      for (const operation of matched) {
        fixturesOf.set(operation, [...(fixturesOf.get(operation) ?? []), fixture]);
      }
    }
    return {
      apply: () => {
        for (const [operation, fixtures] of fixturesOf) {
          byOperation.set(operation, {
            fixtures,
            candidates: fixtures.map((fixture) =>
              toCandidate(
                'runtime-fixture',
                fixture.when,
                fixtureResponses(fixture).map(toContractResponse)
              )
            ),
          });
        }
      },
    };
  };

  return {
    runtime: {
      prepare,
      set: (entries) => {
        const { rejected, apply } = prepare(entries);
        if (apply === undefined) {
          return rejected;
        }
        apply();
        return [];
      },
      list: () => [...new Set([...byOperation.values()].flatMap((entry) => entry.fixtures))],
      clear: (operations) => {
        if (operations === undefined) {
          byOperation.clear();
        } else {
          operations.forEach((operation) => byOperation.delete(operation));
        }
      },
    },
    candidates: (operation) => byOperation.get(operation)?.candidates ?? [],
  };
};
