/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ContractCall } from '../../emulator/fetch/emulator_types';
import type { ContractOperation } from '../../emulator/contract/operation';
import type { ContractRequest, Responder } from '../../emulator/contract/types';
import type { MatchedOperation } from '../../shared/common/matched_operation';
import {
  isGraphQLOperation,
  matchedOperationOf,
  operationLabel,
  sameOperation,
} from '../../shared/common/matched_operation';
import type { ActionFixture } from '../../shared/common/fixtures';
import type { ResponseHandlingFinding } from './response_findings';
import type { ContractContext } from '../contract/create_contract_context';

// Requests one run may send, so a handler that loops can't run for ever.
export const MAX_REQUESTS = 100;

export const isOperation = (operation: ContractOperation, called: MatchedOperation) =>
  sameOperation({ ...operation, source: operation.spec.source }, called);

// The HTTP operation a call matched, so GraphQL, MCP and JSON-RPC calls, which have no status to
// vary, are left out.
export const httpOperationOf = ({ matched }: ContractCall): MatchedOperation | undefined => {
  const operation = matchedOperationOf(matched);
  return operation && !isGraphQLOperation(operation)
    ? { ...operation, method: operation.method.toLowerCase() }
    : undefined;
};

type OptOutMode = 'pagination' | 'errors';

/**
 * Which operations and statuses an action's scoped opt-outs cover, and the ones they list that no
 * check reached, which are reported so stale entries get removed. A scoped opt-out without
 * operations covers every operation, and one without statuses every status.
 */
export const createOptOuts = (action: string, fixture: ActionFixture) => {
  const reached = {
    pagination: { operations: new Set<number>(), statuses: new Set<number>() },
    errors: { operations: new Set<number>(), statuses: new Set<number>() },
  };
  const covers = (mode: OptOutMode, operation: MatchedOperation, status?: number): boolean => {
    const optOut = fixture.responseChecks?.[mode];
    if (typeof optOut !== 'object') {
      return false;
    }
    const { operations } = optOut;
    const statuses = 'statuses' in optOut ? optOut.statuses : undefined;
    const matching = (operations ?? []).flatMap((ref, index) =>
      sameOperation(ref, operation) ? [index] : []
    );
    if (operations !== undefined && matching.length === 0) {
      return false;
    }
    matching.forEach((index) => reached[mode].operations.add(index));
    if (status !== undefined && statuses?.includes(status)) {
      reached[mode].statuses.add(status);
    }
    return statuses === undefined || status === undefined || statuses.includes(status);
  };
  const unused = (mode: OptOutMode): ResponseHandlingFinding[] => {
    const optOut = fixture.responseChecks?.[mode];
    if (typeof optOut !== 'object') {
      return [];
    }
    const statuses = 'statuses' in optOut ? optOut.statuses : undefined;
    return [
      ...(optOut.operations ?? [])
        .filter((_, index) => !reached[mode].operations.has(index))
        .map((ref) => operationLabel({ ...ref, method: ref.method.toLowerCase() })),
      ...(statuses ?? [])
        .filter((status) => !reached[mode].statuses.has(status))
        .map((status) => `HTTP ${status}`),
    ].map((entry) => ({ kind: 'unused-opt-out', action, check: mode, entry }));
  };
  return { covers, unused };
};

export type OptOuts = ReturnType<typeof createOptOuts>;

export interface OpenOptions {
  readonly respond?: Responder;
  readonly sampling?: 'boundary';
  readonly collectionSize?: number;
  /** Whether the fixture's `responses` are served. */
  readonly overrides?: boolean;
}

export type OpenedContext = ContractContext & { readonly exceeded: () => boolean };

/** How an input ran with typical responses. */
export interface Baseline {
  /** Whether it needed the fixture's `responses` to run. */
  readonly overrides: boolean;
  /** The operations those responses answered, when it needed them. */
  readonly overridden: ReadonlySet<string>;
  /** Whether they answered every call, which leaves no response to vary. */
  readonly allOverridden: boolean;
}

/** An action, its inputs, and the auth type its checks run under. */
export interface ActionUnderCheck {
  readonly action: string;
  readonly inputs: readonly unknown[];
  readonly open: (options?: OpenOptions) => Promise<OpenedContext>;
  /**
   * How an input runs with typical responses: without the fixture's `responses` when it can,
   * otherwise with them; `undefined` when it fails either way, a problem of its own (its input,
   * its config or the transport) that the recorder reports.
   */
  readonly baselineOf: (input: unknown) => Promise<Baseline | undefined>;
}

export interface DiscoveredOperation {
  readonly operation: MatchedOperation;
  /** The first input that reaches it. */
  readonly input: unknown;
  /** The requests it got from that input. */
  readonly requests: readonly ContractRequest[];
}

// The operations the action calls, found with every input and typical responses. A handler that
// throws on them still counts for the requests it made first.
export const discoverOperations = async ({
  action,
  inputs,
  open,
}: ActionUnderCheck): Promise<DiscoveredOperation[]> => {
  const discovered = new Map<string, DiscoveredOperation>();
  for (const input of inputs) {
    const seen: Array<{ operation: ContractOperation; request: ContractRequest }> = [];
    const probe = await open({
      respond: (operation, request, context) => {
        seen.push({ operation, request });
        return context.next();
      },
    });
    await probe.runAction(action, input).catch(() => undefined);
    for (const call of probe.emulator.calls.filter(({ token }) => !token)) {
      const operation = httpOperationOf(call);
      const key = operation && operationLabel(operation);
      if (operation && key !== undefined && !discovered.has(key)) {
        discovered.set(key, {
          operation,
          input,
          requests: seen
            .filter((entry) => isOperation(entry.operation, operation))
            .map(({ request }) => request),
        });
      }
    }
  }
  return [...discovered.values()];
};
