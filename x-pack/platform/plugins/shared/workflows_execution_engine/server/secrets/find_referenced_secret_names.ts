/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WorkflowTemplatingEngine } from '../templating_engine';

const SECRETS_ROOT = 'secrets';
// Not after a `.` or a word character: `inputs.secrets.token` and `my_secrets.token` are not secrets.
const SECRET_REFERENCE = /(?<![\w.])secrets\.([A-Za-z_][A-Za-z0-9_]*)/g;
const TAG_START = '{%';
const SECRETS_WORD = /\bsecrets\b/;
const WHOLE_SECRET_OUTPUTS = /\{\{-?\s*secrets\.[A-Za-z_][A-Za-z0-9_]*\s*-?\}\}/g;

const collectStrings = (value: unknown): string[] => {
  if (typeof value === 'string') {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap(collectStrings);
  }
  if (value !== null && typeof value === 'object') {
    return Object.values(value).flatMap(collectStrings);
  }
  return [];
};

const findNamesInVariables = (variables: ReadonlyArray<ReadonlyArray<string | number>>): string[] =>
  variables.flatMap(([root, name]) =>
    root === SECRETS_ROOT && typeof name === 'string' ? [name] : []
  );

/** When the templating engine cannot analyze a text, it is searched for the pattern instead. */
const findNamesInString = (text: string, templatingEngine: WorkflowTemplatingEngine): string[] => {
  const variables = templatingEngine.extractGlobalVariableSegments(text);
  return variables
    ? findNamesInVariables(variables)
    : [...text.matchAll(SECRET_REFERENCE)].map(([, name]) => name);
};

/**
 * Returns the names written as `secrets.<name>` in the templates of a value. A computed name,
 * `secrets[step.item]`, or the whole `secrets` names none, and renders as nothing. A string the
 * templating engine cannot analyze is searched for the pattern instead, which can find more.
 */
export const findReferencedSecretNames = ({
  template,
  templatingEngine,
}: {
  template: unknown;
  templatingEngine: WorkflowTemplatingEngine;
}): string[] => [
  ...new Set(collectStrings(template).flatMap((text) => findNamesInString(text, templatingEngine))),
];

/** When the templating engine cannot analyze a text, any mention of the word counts as a use. */
const usesSecrets = (text: string, templatingEngine: WorkflowTemplatingEngine): boolean => {
  const variables = templatingEngine.extractGlobalVariableSegments(text);
  return variables ? variables.some(([root]) => root === SECRETS_ROOT) : SECRETS_WORD.test(text);
};

/**
 * Whether every use of `secrets` in the templates of a value is the whole expression
 * `{{ secrets.name }}`, with no filter, comparison, condition or other expression, in a string
 * with no tag. A secret that is transformed is not found where a service sends it back, and a
 * condition on it can reveal it. A tag such as `capture` can keep the value and transform it in a
 * part that names no secret, so a string that uses a secret may have none.
 *
 * The whole expressions are removed and the rest must use no secret. Splitting the text into
 * expressions instead would be wrong: a quoted string such as `"}}"` ends an expression early.
 */
export const usesSecretsAsTheyAre = ({
  template,
  templatingEngine,
}: {
  template: unknown;
  templatingEngine: WorkflowTemplatingEngine;
}): boolean =>
  collectStrings(template).every((text) => {
    const rest = text.replace(WHOLE_SECRET_OUTPUTS, '');
    if (usesSecrets(rest, templatingEngine)) {
      return false;
    }
    return rest === text || !rest.includes(TAG_START);
  });
