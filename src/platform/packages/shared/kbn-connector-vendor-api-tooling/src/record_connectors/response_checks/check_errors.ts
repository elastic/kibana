/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '@kbn/connector-specs';
import type { Responder } from '../../emulator/contract/types';
import type { ActionUnderCheck, DiscoveredOperation, OptOuts } from './checked_action';
import type { ResponseHandlingFinding } from './response_findings';
import { operationLabel, sameOperation } from '../../shared/common/matched_operation';
import { JSON_HEADERS } from '../../emulator/contract/json_headers';
import { isOperation } from './checked_action';
import { errorMessage } from '../../emulator/schema/error_message';

// Statuses every operation is answered with, declared by its spec or not: a request the vendor
// refuses (400), unauthenticated (401), throttled (429) or fails to handle (500) is a failure,
// so the handler has to throw.
const FAILURE_STATUSES = [400, 401, 429, 500];

// A lookup may answer a 404 with a result, as "no such resource" is an answer, not a failure.
const NOT_FOUND = 404;

const CRASH_ERRORS: ReadonlyArray<abstract new (...args: never[]) => Error> = [
  TypeError,
  ReferenceError,
  RangeError,
];

// The error statuses an operation declares: exact codes, and 400 or 500 for `4XX` and `5XX`.
const declaredErrorStatuses = (codes: readonly string[]): number[] => {
  const statuses = new Set<number>();
  for (const code of codes) {
    if (/^[45]\d\d$/.test(code)) {
      statuses.add(Number(code));
    } else if (/^[45]XX$/i.test(code)) {
      statuses.add(Number(`${code[0]}00`));
    }
  }
  return [...statuses].sort((a, b) => a - b);
};

const isCrash = (error: unknown): boolean =>
  CRASH_ERRORS.some((crash) => error instanceof crash) ||
  (error instanceof Error && error.message.trim() === '');

export const checkErrors = async (
  { action, open }: ActionUnderCheck,
  discovered: readonly DiscoveredOperation[],
  scope: ConnectorSpec['actions'][string]['scope'],
  optOuts: OptOuts
): Promise<ResponseHandlingFinding[]> => {
  const findings: ResponseHandlingFinding[] = [];
  const { emulator } = await open();
  for (const { operation, input } of discovered) {
    const target = emulator.operations.find(
      (candidate) => candidate.protocol === 'openapi' && sameOperation(candidate, operation)
    );
    const described =
      target?.protocol === 'openapi'
        ? emulator.describeOperation(target.id, { source: target.source })
        : undefined;
    const declared = declaredErrorStatuses(
      (described?.responses ?? []).map(({ status }) => status)
    );
    // Other declared statuses count too, and a 404 only for actions that change something.
    const statuses = [
      ...new Set([
        ...FAILURE_STATUSES,
        ...declared.filter((status) => status !== NOT_FOUND || scope !== 'read'),
      ]),
    ]
      .filter((status) => !optOuts.covers('errors', operation, status))
      .sort((a, b) => a - b);
    for (const status of statuses) {
      const body = { message: `contract-emulator: ${status} from the vendor` };
      const respond: Responder = async (candidate, _request, context) =>
        isOperation(candidate, operation)
          ? { statusCode: status, headers: JSON_HEADERS, body }
          : context.next();
      const { runAction } = await open({ respond });
      const base = { action, operation: operationLabel(operation), status };
      try {
        await runAction(action, input);
        findings.push({ kind: 'error-swallowed', ...base });
      } catch (error) {
        if (isCrash(error)) {
          findings.push({ kind: 'error-crash', ...base, message: errorMessage(error) });
        }
      }
    }
  }
  return findings;
};
