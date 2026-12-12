/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionDefinition } from '@kbn/connector-specs';
import type { ContractCall } from '../../emulator/fetch/emulator_types';
import type { OpenApiDocument, Violation } from '../../emulator/schema/types';
import type { RejectedInput } from './generate_action_inputs';
import type { ManifestOperation } from '../../shared/common/manifest';
import type { ActionRun, LooseInput } from './check_input_strictness';
import { matchedOperationOf, operationLabel } from '../../shared/common/matched_operation';
import type { ActionFixture, QueryOperation } from '../../shared/common/fixtures';
import { matchesPathTemplate } from '../../shared/common/manifest';
import { checkInputStrictness } from './check_input_strictness';
import { toInputJsonSchema } from './generate_action_inputs';

const SAFE_METHODS = new Set(['get', 'head', 'options']);

export interface RequestedPath {
  /** Lowercase. */
  readonly method: string;
  readonly path: string;
}

/** Something about an action's run that needs a look before its recording can be trusted. */
export type RecordingFinding =
  | {
      readonly kind: 'no-input';
      readonly action: string;
      readonly rejected: readonly RejectedInput[];
    }
  | { readonly kind: 'handler-error'; readonly action: string; readonly message: string }
  /** The connector's test, which takes no input, threw though each request it sent matched the spec. */
  | { readonly kind: 'test-error'; readonly action: string; readonly message: string }
  /** The action threw before sending a request under every auth type it was run with. */
  | {
      readonly kind: 'no-auth-type';
      readonly action: string;
      readonly errors: Readonly<Record<string, string>>;
    }
  /** The contract context can't be built for the auth type, so no action ran with it. */
  | { readonly kind: 'auth-type-error'; readonly authType: string; readonly message: string }
  | {
      readonly kind: 'request-violation';
      readonly action: string;
      readonly request: string;
      /** The operation the emulator matched the request to, when it matched one. */
      readonly operation?: ManifestOperation;
      readonly violations: readonly Violation[];
    }
  /** The OAuth scopes the auth type requests don't cover an operation the action calls. */
  | {
      readonly kind: 'insufficient-scope';
      readonly action: string;
      readonly authType: string;
      readonly operation: string;
      readonly violations: readonly Violation[];
    }
  /** A `read` scoped action sent a request that may change state and isn't a listed query. */
  | { readonly kind: 'read-scope'; readonly action: string; readonly request: string }
  /** A fixture query the action never called, or listed for an action that isn't `read`. */
  | { readonly kind: 'unused-query'; readonly action: string; readonly operation: string }
  | {
      readonly kind: 'rejected-response';
      readonly action: string;
      readonly operation: string;
      readonly violations: readonly Violation[];
    }
  /** An input accepts values the vendor field it feeds rejects. */
  | { readonly kind: 'loose-input'; readonly action: string; readonly loose: LooseInput }
  /** A `looseInputs` entry no gap needs: the input is no looser than the vendor field it feeds. */
  | { readonly kind: 'unused-loose-input'; readonly action: string; readonly input: string };

export const toRequestedPath = ({ request }: ContractCall): RequestedPath => {
  const [method, url] = request.split(' ');
  return { method: method.toLowerCase(), path: new URL(url).pathname };
};

const isOperation = (
  { source, method, path }: { source?: string; method: string; path: string },
  matched: ContractCall['matched']
): boolean => {
  const operation = matchedOperationOf(matched);
  return (
    operation !== undefined &&
    (source === undefined || source === operation.source) &&
    method.toLowerCase() === operation.method &&
    path === operation.path
  );
};

const isNamedOperation = (
  { source, name }: { source?: string; name: string },
  matched: ContractCall['matched']
): boolean =>
  matched !== undefined &&
  'name' in matched &&
  (source === undefined || source === matched.source) &&
  name === matched.name;

// GraphQL, MCP and JSON-RPC go over POST whatever they do, so a call counts as read-only by what it
// called: a query, a tool annotated as read-only or a method marked `x-read-only`. Messages such as
// MCP's `initialize` call nothing.
const isSafeCall = (call: ContractCall): boolean =>
  call.protocolMessage === true ||
  ((call.matched !== undefined && 'name' in call.matched) || call.source !== undefined
    ? call.readOnly === true
    : SAFE_METHODS.has(toRequestedPath(call).method));

export const isUnmatched = ({ matched, operation, status }: ContractCall): boolean =>
  matched === undefined && operation === undefined && (status === 404 || status === 405);

// Requests that match no operation, such as those listed in "unmatched", are compared by path.
const isQueryCall = (query: QueryOperation, call: ContractCall): boolean => {
  if ('name' in query) {
    return isNamedOperation(query, call.matched);
  }
  if (!isUnmatched(call)) {
    return isOperation(query, call.matched);
  }
  const { method, path } = toRequestedPath(call);
  return (
    query.source === undefined &&
    query.method.toLowerCase() === method &&
    matchesPathTemplate(query.path, path)
  );
};

// Named by operation, so the runs of one action report each shortfall once.
export const scopeFindingsOf = (
  action: string,
  authType: string,
  calls: readonly ContractCall[]
): RecordingFinding[] =>
  calls.flatMap(({ request, matched, scopeViolations: violations = [] }): RecordingFinding[] => {
    if (violations.length === 0) {
      return [];
    }
    const named = matchedOperationOf(matched);
    const operation = named ? operationLabel({ method: named.method, path: named.path }) : request;
    return [{ kind: 'insufficient-scope', action, authType, operation, violations }];
  });

/** What an action's calls, under every auth type, show about its fixture, scope and inputs. */
export const findingsOfCalls = ({
  action,
  definition,
  fixture,
  calls,
  runs,
  documents,
}: {
  readonly action: string;
  readonly definition: ActionDefinition;
  readonly fixture: ActionFixture;
  readonly calls: readonly ContractCall[];
  readonly runs: readonly ActionRun[];
  readonly documents: Readonly<Record<string, OpenApiDocument>>;
}): RecordingFinding[] => {
  const findings: RecordingFinding[] = [];
  const isRead = definition.scope === 'read';
  const queries = fixture.queries ?? [];
  const usedQueries = new Set<QueryOperation>();
  for (const call of calls) {
    const { request, requestViolations, responseViolations, matched } = call;
    if (isRead && !isSafeCall(call)) {
      const query = queries.find((candidate) => isQueryCall(candidate, call));
      if (query) {
        usedQueries.add(query);
      } else {
        findings.push({ kind: 'read-scope', action, request });
      }
    }
    if (requestViolations.length > 0) {
      findings.push({
        kind: 'request-violation',
        action,
        request,
        ...(matched?.source !== undefined && 'method' in matched
          ? { operation: { source: matched.source, method: matched.method, path: matched.path } }
          : {}),
        violations: requestViolations,
      });
    }
    const named = matchedOperationOf(matched);
    if (
      named &&
      responseViolations.length > 0 &&
      fixture.responses?.some((response) => isOperation(response, matched))
    ) {
      const operation = operationLabel({ method: named.method, path: named.path });
      findings.push({
        kind: 'rejected-response',
        action,
        operation,
        violations: responseViolations,
      });
    }
  }
  for (const query of queries.filter((candidate) => !usedQueries.has(candidate))) {
    const operation =
      'name' in query ? query.name : operationLabel({ method: query.method, path: query.path });
    findings.push({ kind: 'unused-query', action, operation });
  }
  const strictness = checkInputStrictness({
    inputSchema: toInputJsonSchema(definition),
    runs,
    documents,
    allowed: fixture.looseInputs?.inputs,
  });
  for (const loose of strictness.loose) {
    findings.push({ kind: 'loose-input', action, loose });
  }
  for (const input of strictness.unusedAllowed) {
    findings.push({ kind: 'unused-loose-input', action, input });
  }
  return findings;
};
