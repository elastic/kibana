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
const SECRETS_VARIABLE = /(?<![\w.])secrets\b/;
const WHOLE_SECRET_OUTPUTS = /\{\{-?\s*secrets\.[A-Za-z_][A-Za-z0-9_]*\s*-?\}\}/g;

type VariableSegments = ReadonlyArray<string | number>;

/**
 * The paths of the global variables a text reads, or `null` when it cannot be analyzed: it does
 * not parse, or a path is computed, as in `secrets[foreach.item]`.
 */
const getGlobalVariableSegments = (text: string): VariableSegments[] | null => {
  // A whole-value expression, `${{ … }}`, is parsed as the `{{ … }}` it contains.
  const template = text.startsWith('${{') && text.endsWith('}}') ? text.substring(1) : text;
  if (!TEMPLATE_SYNTAX.test(template)) {
    return [];
  }
  try {
    const paths = getLiquidInstance().globalVariableSegmentsSync(parseTemplateString(template));
    const staticPaths = paths.filter((path): path is Array<string | number> =>
      path.every((segment) => typeof segment === 'string' || typeof segment === 'number')
    );
    return staticPaths.length === paths.length ? staticPaths : null;
  } catch {
    return null;
  }
};

/**
 * Whether a text reads the `secrets` variable. A text that cannot be analyzed is searched for the
 * word instead, which can find more.
 */
const usesSecrets = (text: string): boolean => {
  // Checked first because almost no text uses secrets, and analyzing one means parsing it.
  if (!SECRETS_VARIABLE.test(text)) {
    return false;
  }
  const paths = getGlobalVariableSegments(text);
  return paths ? paths.some(([root]) => root === SECRETS_ROOT) : true;
};

/**
 * The names a text writes as `secrets.<name>`. A computed name, `secrets[foreach.item]`, or the
 * whole `secrets` names none. A text that cannot be analyzed is searched for the pattern instead,
 * which can find more.
 */
const findNames = (text: string): string[] => {
  const paths = getGlobalVariableSegments(text);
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
 */
const transformsSecrets = (text: string): boolean => {
  const rest = text.replace(WHOLE_SECRET_OUTPUTS, '');
  if (usesSecrets(rest)) {
    return true;
  }
  return rest !== text && rest.includes(TAG_START);
};

export interface SecretsInText {
  /** The names written as `secrets.<name>`. */
  readonly names: string[];
  /** Whether any use is not the whole expression `{{ secrets.name }}`. */
  readonly transformsSecrets: boolean;
}

/** How a text of a workflow uses secrets, or `undefined` when it uses none. */
export const analyzeSecretsInText = (text: string): SecretsInText | undefined =>
  usesSecrets(text)
    ? { names: findNames(text), transformsSecrets: transformsSecrets(text) }
    : undefined;
