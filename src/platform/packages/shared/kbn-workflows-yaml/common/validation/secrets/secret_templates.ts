/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getLiquidInstance, parseTemplateString } from '../../liquid/liquid_parse_cache';

const SECRETS_ROOT = 'secrets';
const TEMPLATE_SYNTAX = /\{\{|\{%/;
const TAG_START = '{%';
// Not after a `.` or a word character: `inputs.secrets.token` and `my_secrets.token` are not secrets.
const SECRET_REFERENCE = /(?<![\w.])secrets\.([A-Za-z_][A-Za-z0-9_]*)/g;
// Any word `secrets`, even after a `.`: only the Liquid parser can tell `inputs.secrets.token`
// from `(0..secrets.token)`, so this quick check must find at least what the parser finds.
const SECRETS_VARIABLE = /\bsecrets\b/;
const WHOLE_SECRET_OUTPUTS = /\{\{-?\s*secrets\.[A-Za-z_][A-Za-z0-9_]*\s*-?\}\}/g;

type VariablePaths = ReturnType<ReturnType<typeof getLiquidInstance>['globalVariableSegmentsSync']>;

/**
 * The paths of the global variables a text reads, or `null` when it does not parse. A computed
 * segment, as in `secrets[foreach.item]`, is kept as it is: only the root and a written name matter.
 */
const getGlobalVariablePaths = (text: string): VariablePaths | null => {
  // A whole-value expression, `${{ … }}`, is parsed as the `{{ … }}` it contains.
  const template = text.startsWith('${{') && text.endsWith('}}') ? text.substring(1) : text;
  if (!TEMPLATE_SYNTAX.test(template)) {
    return [];
  }
  try {
    return getLiquidInstance().globalVariableSegmentsSync(parseTemplateString(template));
  } catch {
    return null;
  }
};

/** Whether the paths of a text, or a text that cannot be analyzed, read the `secrets` variable. */
const readsSecrets = (paths: VariablePaths | null): boolean =>
  paths ? paths.some(([root]) => root === SECRETS_ROOT) : true;

/**
 * Whether a text reads the `secrets` variable. A text that cannot be analyzed is searched for the
 * word instead, which can find more.
 */
const usesSecrets = (text: string): boolean =>
  // Checked first because almost no text uses secrets, and analyzing one means parsing it.
  SECRETS_VARIABLE.test(text) && readsSecrets(getGlobalVariablePaths(text));

/**
 * The names a text writes as `secrets.<name>`. A computed name, `secrets[foreach.item]`, or the
 * whole `secrets` names none. A text that cannot be analyzed is searched for the pattern instead,
 * which can find more.
 */
const findNames = (text: string, paths: VariablePaths | null): string[] => {
  const names = paths
    ? paths.flatMap(([root, name]) =>
        root === SECRETS_ROOT && typeof name === 'string' ? [name] : []
      )
    : [...text.matchAll(SECRET_REFERENCE)].map(([, name]) => name);
  return [...new Set(names)];
};

/**
 * Whether a text does anything with `secrets` other than the whole expression `{{ secrets.name }}`:
 * a filter, a comparison, a condition or any other expression, a computed name, the whole
 * `secrets`, or a tag anywhere in a text that uses a secret. A secret that is transformed is not
 * found where a service sends it back, and a condition on it can reveal it. A tag such as `capture`
 * can keep the value and transform it in a part that names no secret.
 *
 * The whole expressions are removed and the rest must use no secret. Splitting the text into
 * expressions instead would be wrong: a quoted string such as `"}}"` ends an expression early.
 *
 * The text must use secrets, so when no whole expression is removed the rest does too, without
 * analyzing the same text again.
 */
const transformsSecrets = (text: string): boolean => {
  const rest = text.replace(WHOLE_SECRET_OUTPUTS, '');
  if (rest === text || usesSecrets(rest)) {
    return true;
  }
  return rest.includes(TAG_START);
};

export interface SecretsInText {
  /** The names written as `secrets.<name>`. */
  readonly names: string[];
  /** Whether any use is not the whole expression `{{ secrets.name }}`. */
  readonly transformsSecrets: boolean;
}

/** How a text of a workflow uses secrets, or `undefined` when it uses none. */
export const analyzeSecretsInText = (text: string): SecretsInText | undefined => {
  if (!SECRETS_VARIABLE.test(text)) {
    return undefined;
  }
  // Analyzed once for both the check and the names: analyzing a long text is the cost.
  const paths = getGlobalVariablePaths(text);
  return readsSecrets(paths)
    ? { names: findNames(text, paths), transformsSecrets: transformsSecrets(text) }
    : undefined;
};
