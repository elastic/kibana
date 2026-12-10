/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Document, LineCounter } from 'yaml';
import { isValidSecretName } from '@kbn/secrets';
import type { WorkflowValidationRuleId } from '@kbn/workflows';
import type { SecretUse, YamlValidationResult } from '@kbn/workflows-yaml';
import { findSecretUses } from '@kbn/workflows-yaml';
import { findSecretProblems } from '../../../../common/lib/find_secret_problems';
import { describeUnknownSecret } from '../../../../common/lib/secret_problem_messages';
import type { EditorSecrets } from '../../../entities/secrets';

const toMarker = ({
  use,
  ruleId,
  severity,
  message,
  key,
  lineCounter,
}: {
  use: SecretUse;
  ruleId: WorkflowValidationRuleId;
  severity: 'error' | 'warning';
  message: string;
  /** Tells apart the markers of one text. */
  key: string;
  lineCounter: LineCounter;
}): YamlValidationResult => {
  const start = lineCounter.linePos(use.range.start);
  const end = lineCounter.linePos(use.range.end);
  return {
    id: `secret-validation-${ruleId}-${use.range.start}-${key}`,
    owner: 'secret-validation',
    ruleId,
    severity,
    message,
    hoverMessage: null,
    startLineNumber: start.line,
    startColumn: start.col,
    endLineNumber: end.line,
    endColumn: end.col,
  };
};

// Valid names that match no secret, in uses that break no other rule.
const findUnknownNames = ({
  uses,
  list,
  lineCounter,
}: {
  uses: readonly SecretUse[];
  list: NonNullable<EditorSecrets['list']>;
  lineCounter: LineCounter;
}): YamlValidationResult[] => {
  const existing = new Set(list.map(({ name }) => name));
  return uses.flatMap((use) =>
    use.problem
      ? []
      : use.names
          .filter((name) => isValidSecretName(name) && !existing.has(name))
          .map((name) =>
            toMarker({
              use,
              ruleId: 'unknownSecret',
              severity: 'warning',
              message: describeUnknownSecret(name),
              key: name,
              lineCounter,
            })
          )
  );
};

/**
 * The `secret-validation` rules the server runs on save, plus a warning for a name that matches no
 * secret of the space, which only the editor checks: the secret can be created after the save.
 */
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
  const problems = findSecretProblems(uses).map(({ use, ruleId, message }, index) =>
    toMarker({ use, ruleId, severity: 'error', message, key: String(index), lineCounter })
  );
  const unknownNames = secrets.list
    ? findUnknownNames({ uses, list: secrets.list, lineCounter })
    : [];
  return [...problems, ...unknownNames];
};
