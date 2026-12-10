/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '@kbn/connector-specs';
import { checkRecordedConnector } from '../../record_connectors/response_checks/check_recorded_connector';
import {
  describeResponseFindings,
  isResponseProblem,
  responseFindingKey,
} from '../../record_connectors/response_checks/response_findings';
import { errorMessage } from '../../emulator/schema/error_message';
import type { DriftProblem } from '../../shared/common/problems';
import { NoUsableAuthTypeError } from '../../record_connectors/record/fixture_inputs';
import { otherProblem } from '../../shared/common/problems';

export interface ResponseProblems {
  /** Every problem, including the checks failing to run at all. */
  readonly all: readonly string[];
  readonly byAction: Readonly<Record<string, readonly string[]>>;
  /** What identifies each problem, for a later run to leave out as known. */
  readonly keys: readonly string[];
}

// How the handlers handle boundary, paginated and error responses against the artifacts in a
// folder, leaving out the `known` problems.
export const responseProblemsOf = async (
  connector: ConnectorSpec,
  directory: string,
  known: ReadonlySet<string> = new Set()
): Promise<ResponseProblems> => {
  try {
    const findings = (await checkRecordedConnector({ connector, directory })).filter(
      isResponseProblem
    );
    const fresh = findings.filter((finding) => !known.has(responseFindingKey(finding)));
    const byAction: Record<string, string[]> = {};
    for (const action of new Set(fresh.map((finding) => finding.action))) {
      byAction[action] = describeResponseFindings(
        fresh.filter((finding) => finding.action === action)
      );
    }
    return {
      all: Object.values(byAction).flat(),
      byAction,
      keys: findings.map(responseFindingKey),
    };
  } catch (error) {
    const problem = `The response handling checks couldn't run: ${errorMessage(error)}`;
    return { all: known.has(problem) ? [] : [problem], byAction: {}, keys: [problem] };
  }
};

/**
 * What a recording that failed outright found, with its parts where it has them: a spec whose
 * schemas don't validate names each one, so an issue can table them rather than read them back
 * out of the error's message.
 */
export const problemsOfFailure = (error: unknown): DriftProblem[] => {
  if (!(error instanceof NoUsableAuthTypeError)) {
    return [otherProblem(errorMessage(error))];
  }
  return error.authTypes.flatMap(({ authType, message, schemas }) =>
    schemas && schemas.length > 0
      ? schemas.map(({ operation, location, message: schemaMessage }) => ({
          kind: 'invalid-schema' as const,
          authType,
          operation,
          location,
          message: schemaMessage,
        }))
      : [otherProblem(`Auth type ${authType}: ${message}`)]
  );
};
