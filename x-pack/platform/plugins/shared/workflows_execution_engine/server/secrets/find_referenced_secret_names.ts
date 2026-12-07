/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WorkflowTemplatingEngine } from '../templating_engine';

const SECRETS_ROOT = 'secrets';
const SECRET_REFERENCE = /\bsecrets\.([A-Za-z_][A-Za-z0-9_]*)/g;
const TEMPLATE_PARTS = /\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}/g;
const TAG_START = '{%';
const SECRETS_WORD = /\bsecrets\b/;
const WHOLE_SECRET_OUTPUT = /^\{\{-?\s*secrets\.[A-Za-z_][A-Za-z0-9_]*\s*-?\}\}$/;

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

/** Searches every string for the pattern. It finds the names of any template, and more. */
const findNamesInText = (template: unknown): string[] =>
  collectStrings(template).flatMap((text) =>
    [...text.matchAll(SECRET_REFERENCE)].map(([, name]) => name)
  );

/**
 * Returns the names written as `secrets.<name>` in the templates of a value. A computed name,
 * `secrets[step.item]`, or the whole `secrets` names none, and renders as nothing. When the
 * templating engine cannot analyze a template, the strings are searched for the pattern instead.
 */
export const findReferencedSecretNames = ({
  template,
  templatingEngine,
}: {
  template: unknown;
  templatingEngine: WorkflowTemplatingEngine;
}): string[] => {
  const variables = templatingEngine.extractGlobalVariableSegments(template);
  return [...new Set(variables ? findNamesInVariables(variables) : findNamesInText(template))];
};

/** When the templating engine cannot analyze a part, any mention of the word counts as a use. */
const usesSecrets = (part: string, templatingEngine: WorkflowTemplatingEngine): boolean => {
  const variables = templatingEngine.extractGlobalVariableSegments(part);
  return variables ? variables.some(([root]) => root === SECRETS_ROOT) : SECRETS_WORD.test(part);
};

/**
 * Whether every use of `secrets` in the templates of a value is the whole expression
 * `{{ secrets.name }}`, with no filter, comparison, condition or other expression, in a string
 * with no tag. A secret that is transformed is not found where a service sends it back, and a
 * condition on it can reveal it. A tag such as `capture` can keep the value and transform it in a
 * part that names no secret, so a string that uses a secret may have none.
 */
export const usesSecretsAsTheyAre = ({
  template,
  templatingEngine,
}: {
  template: unknown;
  templatingEngine: WorkflowTemplatingEngine;
}): boolean =>
  collectStrings(template).every((text) => {
    const parts = text.match(TEMPLATE_PARTS) ?? [];
    const secretParts = parts.filter((part) => usesSecrets(part, templatingEngine));
    return (
      secretParts.length === 0 ||
      (secretParts.every((part) => WHOLE_SECRET_OUTPUT.test(part)) &&
        !parts.some((part) => part.startsWith(TAG_START)))
    );
  });
