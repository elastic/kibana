/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Document, LineCounter } from 'yaml';
import type { SecretMetadata } from '@kbn/secrets';
import { isValidSecretName } from '@kbn/secrets';
import { WORKFLOW_VALIDATION_RULES } from '@kbn/workflows';
import type { SecretExpressionInText, SecretUse, YamlValidationResult } from '@kbn/workflows-yaml';
import { findSecretExpressionsInText, findSecretUses } from '@kbn/workflows-yaml';
import type { SecretProblem } from '../../../../common/lib/find_secret_problems';
import { findSecretProblems } from '../../../../common/lib/find_secret_problems';
import { describeUnknownSecret } from '../../../../common/lib/secret_problem_messages';
import type { EditorSecrets } from '../../../entities/secrets';

type SourceRange = SecretUse['range'];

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
        .map((name) => ({
          ruleId: 'unknownSecret',
          message: describeUnknownSecret(name),
          use,
          name,
        }))
    );
};

/** The expressions of a text, with their ranges in the YAML source. */
const findSecretExpressions = ({
  yamlString,
  use: { range, text },
}: {
  yamlString: string;
  use: SecretUse;
}): SecretExpressionInText[] => {
  // The first line of a block, `|` or `>`, is not in the text but can have a comment with braces.
  const source = yamlString
    .slice(range.start, range.end)
    .replace(/^[|>].*/, (header) => ' '.repeat(header.length));
  // Quotes and whitespace can differ between the text and its source, but braces do not: the nth
  // `{{` or `}}` of one is the nth of the other.
  const findInSource = ({ braces, textEnd }: { braces: string; textEnd: number }): number => {
    const nth = text.slice(0, textEnd).split(braces).length - 1;
    return range.start + source.split(braces, nth).join(braces).length;
  };
  return findSecretExpressionsInText(text).map((expression) => ({
    ...expression,
    range: {
      start: findInSource({ braces: '{{', textEnd: expression.range.start + 2 }),
      end: findInSource({ braces: '}}', textEnd: expression.range.end }) + 2,
    },
  }));
};

// The editor renders hovers as trusted Markdown with HTML, and any user who manages secrets writes
// descriptions, so all punctuation is escaped to show them as plain text.
const describeSecret = ({ description }: SecretMetadata): string | null =>
  description ? description.replace(/[!-/:-@[-`{-~]/g, '\\$&') : null;

/** The expressions a problem is about, or the whole text when it is about none, as with a tag. */
const getProblemRanges = ({
  problem: { ruleId, name, use },
  expressions,
}: {
  problem: SecretProblem;
  expressions: readonly SecretExpressionInText[];
}): SourceRange[] => {
  const ranges = expressions
    .filter(({ names, transformsSecrets }) => {
      if (name !== undefined) {
        return names.includes(name);
      }
      return ruleId !== 'secretTransformed' || transformsSecrets;
    })
    .map(({ range }) => range);
  return ranges.length > 0 ? ranges : [use.range];
};

/**
 * The secret rules the server checks on save, plus a warning for each unknown secret name. Each
 * secret that exists and breaks no rule gets a result too, so that it is highlighted as a valid
 * variable is.
 */
export const validateSecrets = ({
  yamlString,
  yamlDocument,
  lineCounter,
  secrets,
}: {
  yamlString: string;
  yamlDocument: Document;
  lineCounter: LineCounter;
  secrets: EditorSecrets;
}): YamlValidationResult[] => {
  const uses = findSecretUses(yamlDocument);
  const expressionsByUse = new Map(
    uses.map((use) => [use, findSecretExpressions({ yamlString, use })])
  );
  const problems = [
    ...findSecretProblems(uses),
    ...(secrets.list ? findUnknownNames({ uses, list: secrets.list }) : []),
  ];

  const toPosition = ({ start, end }: SourceRange) => {
    const startPosition = lineCounter.linePos(start);
    const endPosition = lineCounter.linePos(end);
    return {
      startLineNumber: startPosition.line,
      startColumn: startPosition.col,
      endLineNumber: endPosition.line,
      endColumn: endPosition.col,
    };
  };

  const markedStarts = new Set<number>();
  const problemResults = problems.flatMap((problem, index) =>
    getProblemRanges({ problem, expressions: expressionsByUse.get(problem.use) ?? [] }).map(
      (range): YamlValidationResult => {
        markedStarts.add(range.start);
        return {
          // One expression can have several markers, which the index tells apart.
          id: `secret-validation-${problem.ruleId}-${range.start}-${index}`,
          owner: 'secret-validation',
          ruleId: problem.ruleId,
          severity: WORKFLOW_VALIDATION_RULES[problem.ruleId].defaultSeverity,
          message: problem.message,
          hoverMessage: null,
          ...toPosition(range),
        };
      }
    )
  );

  // Until the secrets load, whether a secret exists is not known, so none is shown as valid.
  const secretsByName = new Map<string, SecretMetadata>(
    secrets.list?.map((secret) => [secret.name, secret])
  );
  const validExpressions = secrets.list
    ? uses
        .filter(({ problem }) => !problem)
        .flatMap((use) => expressionsByUse.get(use) ?? [])
        .filter(({ range }) => !markedStarts.has(range.start))
    : [];

  return [
    ...problemResults,
    ...validExpressions.map(({ names: [name], range }): YamlValidationResult => {
      const secret = secretsByName.get(name);
      return {
        id: `secret-validation-valid-${range.start}`,
        owner: 'secret-validation',
        severity: null,
        message: null,
        hoverMessage: secret ? describeSecret(secret) : null,
        ...toPosition(range),
      };
    }),
  ];
};
