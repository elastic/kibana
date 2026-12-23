/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Output, Tag, TypeGuards, type Template } from 'liquidjs';
import { getLiquidInstance, parseTemplateString } from '../../liquid/liquid_parse_cache';

const SECRETS_ROOT = 'secrets';
const TEMPLATE_SYNTAX = /\{\{|\{%/;
// Any word `secrets`, even after a `.`: only the Liquid parser can tell `inputs.secrets.token`
// from `(0..secrets.token)`, so this quick check must find at least what the parser finds.
const SECRETS_VARIABLE = /\bsecrets\b/;

type VariablePaths = ReturnType<ReturnType<typeof getLiquidInstance>['globalVariableSegmentsSync']>;

interface ParsedText {
  readonly templates: Template[];
  /**
   * The paths of the global variables the text reads. A computed segment, as in
   * `secrets[foreach.item]`, is kept as it is: only the root and a written name matter.
   */
  readonly paths: VariablePaths;
}

const getPaths = (templates: Template[]): VariablePaths =>
  getLiquidInstance().globalVariableSegmentsSync(templates);

const parseTemplates = (text: string): { templates: Template[]; offset: number } | null => {
  // A whole-value expression, `${{ … }}`, is parsed as the `{{ … }}` it contains.
  const isDynamic = text.startsWith('${{') && text.endsWith('}}');
  const template = isDynamic ? text.substring(1) : text;
  if (!TEMPLATE_SYNTAX.test(template)) {
    return { templates: [], offset: 0 };
  }
  try {
    return { templates: parseTemplateString(template), offset: isDynamic ? 1 : 0 };
  } catch {
    return null;
  }
};

/** The Liquid of a text and the global variables it reads, or `null` when it does not parse. */
const parseText = (text: string): ParsedText | null => {
  const parsed = parseTemplates(text);
  if (!parsed) {
    return null;
  }
  const { templates } = parsed;
  return { templates, paths: getPaths(templates) };
};

const readsSecrets = (paths: VariablePaths): boolean =>
  paths.some(([root]) => root === SECRETS_ROOT);

/**
 * The names a text writes as `secrets.<name>`. A computed name, `secrets[foreach.item]`, or the
 * whole `secrets` names none.
 */
const findNames = (paths: VariablePaths): string[] => {
  const names = paths.flatMap(([root, name]) =>
    root === SECRETS_ROOT && typeof name === 'string' ? [name] : []
  );
  return [...new Set(names)];
};

/** Exactly `{{ secrets.<name> }}`: no filter, no operator, no computed name. */
const isWholeSecretOutput = ({ value: { filters, initial } }: Output): boolean => {
  if (filters.length > 0) {
    return false;
  }
  const [token, ...rest] = initial.postfix;
  if (rest.length > 0 || !TypeGuards.isPropertyAccessToken(token)) {
    return false;
  }
  const { variable, props } = token;
  return (
    variable === undefined &&
    props.length === 2 &&
    props.every(TypeGuards.isWordToken) &&
    props[0].content === SECRETS_ROOT
  );
};

/**
 * Whether a text does anything with `secrets` other than the whole expression `{{ secrets.name }}`:
 * a filter, a comparison, a condition or any other expression, a computed name, the whole
 * `secrets`, or a tag anywhere in a text that uses a secret. A secret that is transformed is not
 * found where a service sends it back, and a condition on it can reveal it. A tag such as `capture`
 * can keep the value and transform it in a part that names no secret.
 */
const transformsSecrets = (templates: Template[]): boolean =>
  templates.some(
    (template) =>
      template instanceof Tag ||
      (template instanceof Output &&
        SECRETS_VARIABLE.test(template.token.content) &&
        !isWholeSecretOutput(template) &&
        readsSecrets(getPaths([template])))
  );

export interface SecretsInText {
  /** The names written as `secrets.<name>`. */
  readonly names: string[];
  /** Whether any use is not the whole expression `{{ secrets.name }}`. */
  readonly transformsSecrets: boolean;
}

/** One `{{ }}` expression in a text that reads secrets, with its offsets in that text. */
export interface SecretExpressionInText extends SecretsInText {
  readonly range: { readonly start: number; readonly end: number };
}

/** How a text of a workflow uses secrets, or `undefined` when it uses none. */
export const analyzeSecretsInText = (text: string): SecretsInText | undefined => {
  if (!SECRETS_VARIABLE.test(text)) {
    return undefined;
  }
  const parsed = parseText(text);
  // A text that does not parse cannot be rendered, so it may hold a secret used in any way.
  if (!parsed) {
    return { names: [], transformsSecrets: true };
  }
  const { templates, paths } = parsed;
  return readsSecrets(paths)
    ? { names: findNames(paths), transformsSecrets: transformsSecrets(templates) }
    : undefined;
};

/** Each top-level `{{ }}` expression in a text that reads secrets, with its range in `text`. */
export const findSecretExpressionsInText = (text: string): SecretExpressionInText[] => {
  if (!SECRETS_VARIABLE.test(text)) {
    return [];
  }
  const parsed = parseTemplates(text);
  if (!parsed) {
    return [];
  }
  const { templates, offset } = parsed;
  return templates.flatMap((template): SecretExpressionInText[] => {
    if (!(template instanceof Output) || !SECRETS_VARIABLE.test(template.token.content)) {
      return [];
    }
    const paths = getPaths([template]);
    if (!readsSecrets(paths)) {
      return [];
    }
    return [
      {
        names: findNames(paths),
        transformsSecrets: !isWholeSecretOutput(template),
        range: {
          start: template.token.begin + offset,
          end: template.token.end + offset,
        },
      },
    ];
  });
};
