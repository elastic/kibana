/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WorkflowTemplatingEngine } from '../templating_engine';

const SECRETS_ROOT = 'secrets';
const SECRET_REFERENCE = /\bsecrets\.([A-Za-z_][A-Za-z0-9_]*)/g;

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
