/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RecordingFinding } from './recording_findings';
import { FIXTURES, OVERLAY } from '../../shared/common/vendor_api_files';
import type { DriftProblem } from '../../shared/common/problems';
import { otherProblem, problemTextOf } from '../../shared/common/problems';
import type { UpdateVendorApiResult } from './update_vendor_api_types';
import { operationLabel } from '../../shared/common/matched_operation';

/** The action a finding is about, when it is about one. */
const actionOf = (finding: RecordingFinding): string | undefined =>
  'action' in finding ? finding.action : undefined;

/**
 * What a finding says, without naming the action it is about: {@link actionOf} has that, and
 * `problemText` puts the two together for the list the script prints.
 */
const describeFinding = (finding: RecordingFinding): string => {
  switch (finding.kind) {
    case 'no-input':
      return `no generated input passes the action's schema; add an input to ${FIXTURES}`;
    case 'handler-error':
      return `the handler threw: ${finding.message}`;
    case 'test-error':
      return `the connector's test threw though every request it sent is in the spec: ${finding.message}; fix the handler, or add the response it expects to ${FIXTURES}`;
    case 'no-auth-type':
      return `threw before sending a request under every auth type: ${Object.entries(finding.errors)
        .map(([authType, message]) => `${authType}: ${message}`)
        .join('; ')}`;
    case 'auth-type-error':
      return `auth type ${finding.authType} can't be used against the contract emulator, so no action was recorded with it: ${finding.message}`;
    case 'request-violation':
      return `${finding.request} breaks the spec: ${finding.violations
        .map(({ message }) => message)
        .join('; ')}`;
    case 'insufficient-scope':
      return `under auth type ${finding.authType}, ${
        finding.operation
      } needs OAuth scopes the auth type doesn't request: ${finding.violations
        .map(({ message }) => message)
        .join(
          '; '
        )}; add one to the auth type's default "scope", or correct the spec's scopes in ${OVERLAY}`;
    case 'read-scope':
      return `has scope 'read' but sent ${finding.request}; if the operation only queries, add it to the action's "queries" in ${FIXTURES}, otherwise correct the scope`;
    case 'unused-query':
      return `lists ${finding.operation} in "queries" in ${FIXTURES}, but no request of a 'read' scoped run needed it; remove it`;
    case 'rejected-response':
      return `the response override for ${finding.operation} breaks the spec: ${finding.violations
        .map(({ message }) => message)
        .join('; ')}`;
    case 'loose-input': {
      const { input, operation, parameter, gap } = finding.loose;
      return `input "${input}" accepts more than ${operation} allows for its ${parameter}, which declares ${gap.keyword} ${gap.vendor} where the input declares ${gap.connector}; tighten the input, or record why it is looser under "looseInputs" in ${FIXTURES}`;
    }
    case 'unused-loose-input':
      return `lists input "${finding.input}" under "looseInputs" in ${FIXTURES}, but it is no looser than the vendor field it feeds; remove it`;
  }
};

/** A finding as the script lists it: the action it is about, then what it says. */
const problemText = (finding: RecordingFinding): string => {
  const action = actionOf(finding);
  const described = describeFinding(finding);
  return action === undefined ? described : `${action}: ${described}`;
};

const PROBLEM_KINDS: Readonly<Record<RecordingFinding['kind'], boolean>> = {
  'no-input': false,
  'handler-error': false,
  'test-error': true,
  'no-auth-type': true,
  'auth-type-error': true,
  'request-violation': true,
  'insufficient-scope': true,
  'read-scope': true,
  'unused-query': true,
  'rejected-response': true,
  'loose-input': true,
  'unused-loose-input': true,
};

const isProblem = ({ kind }: RecordingFinding): boolean => PROBLEM_KINDS[kind];

// Each generated input reports its own findings, which are often the same. The list the script
// prints names the action a problem is about; `byAction` keys by it. A problem about no action
// keeps its parts, so an issue can table it; `addOther` takes the parts, and `add` the text of
// one that has none of its own.
export const createProblems = () => {
  const all = new Set<string>();
  const byAction = new Map<string, Set<string>>();
  const other = new Map<string, DriftProblem>();
  const addOther = (problem: DriftProblem, text = problemTextOf(problem)) => {
    all.add(text);
    other.set(text, problem);
  };
  const add = (text: string, action?: string) => {
    if (action === undefined) {
      addOther(otherProblem(text), text);
      return;
    }
    all.add(`${action}: ${text}`);
    const own = byAction.get(action) ?? new Set<string>();
    own.add(text);
    byAction.set(action, own);
  };
  return { all, byAction, other, add, addOther };
};

export type Problems = ReturnType<typeof createProblems>;

/**
 * Sorts the recording's findings into problems and warnings, and returns, per action, the
 * operations whose requests break the spec.
 */
export const classifyFindings = (
  findings: readonly RecordingFinding[],
  problems: Problems,
  warnings: Set<string>
): UpdateVendorApiResult['violatedOperationsByAction'] => {
  const violated = new Map<string, Map<string, { source: string; operation: string }>>();
  for (const finding of findings) {
    if (finding.kind === 'request-violation' && finding.operation !== undefined) {
      const { source, method, path: operationPath } = finding.operation;
      const operation = operationLabel({ method, path: operationPath });
      const own = violated.get(finding.action) ?? new Map();
      own.set(operationLabel({ source, method, path: operationPath }), { source, operation });
      violated.set(finding.action, own);
    }
    if (isProblem(finding)) {
      problems.add(describeFinding(finding), actionOf(finding));
    } else {
      warnings.add(problemText(finding));
    }
  }
  return Object.fromEntries([...violated].map(([action, own]) => [action, [...own.values()]]));
};
