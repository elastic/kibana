/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Document, LineCounter } from 'yaml';
import { isValidSecretName } from '@kbn/secrets';
import { WORKFLOW_VALIDATION_RULES } from '@kbn/workflows';
import type { SecretUse, YamlValidationResult } from '@kbn/workflows-yaml';
import { findSecretUses } from '@kbn/workflows-yaml';
import type { SecretProblem } from '../../../../common/lib/find_secret_problems';
import { findSecretProblems } from '../../../../common/lib/find_secret_problems';
import { describeUnknownSecret } from '../../../../common/lib/secret_problem_messages';
import type { EditorSecrets } from '../../../entities/secrets';

// Valid names that match no secret, in uses that break no other rule.
const findUnknownNames = ({
  uses,
  list,
}: {
  uses: readonly SecretUse[];
  list: NonNullable<EditorSecrets['list']>;
}): SecretProblem[] => {
  const existing = new Set(list.map(({ name }) => name));
  return uses
    .filter(({ problem }) => !problem)
    .flatMap((use) =>
      use.names
        .filter((name) => isValidSecretName(name) && !existing.has(name))
        .map((name) => ({ ruleId: 'unknownSecret', message: describeUnknownSecret(name), use }))
    );
};

/** The secret rules the server checks on save, plus a warning for each unknown secret name. */
export const validateSecrets = ({
  yamlDocument,
  lineCounter,
  secrets,
}: {
  yamlDocument: Document;
  lineCounter: LineCounter;
  secrets: EditorSecrets;
}): YamlValidationResult[] => {
  const uses = findSecretUses(yamlDocument);
  const problems = [
    ...findSecretProblems(uses),
    ...(secrets.list ? findUnknownNames({ uses, list: secrets.list }) : []),
  ];

  return problems.map(({ ruleId, message, use: { range } }, index) => {
    const start = lineCounter.linePos(range.start);
    const end = lineCounter.linePos(range.end);
    return {
      // One text can have several markers, which the index tells apart.
      id: `secret-validation-${ruleId}-${range.start}-${index}`,
      owner: 'secret-validation',
      ruleId,
      severity: WORKFLOW_VALIDATION_RULES[ruleId].defaultSeverity,
      message,
      hoverMessage: null,
      startLineNumber: start.line,
      startColumn: start.col,
      endLineNumber: end.line,
      endColumn: end.col,
    };
  });
};
