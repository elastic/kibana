/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export type ParsedVars = Array<
  | { content: string; type: 'nonvar' }
  | { content: { default: null | string; name: string }; type: 'var' }
>;

/**
 * Param values normally are strings, but project monitors and the API accept numbers and
 * booleans too. Those are converted to strings, keeping `0` and `false`. Strings are trimmed,
 * and anything empty or non-primitive yields `undefined` so that the default applies.
 */
const paramToString = (value: unknown): string | undefined => {
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (typeof value === 'string') {
    return value.trim() || undefined;
  }
  return undefined;
};

export function replaceVarsWithParams(vars: ParsedVars, params: Record<string, unknown>) {
  return vars
    .map((v) => {
      if (v.type === 'nonvar') {
        return v.content;
      }
      return (
        paramToString(params[v.content.name]) || v.content.default || '${' + v.content.name + '}'
      );
    })
    .join('');
}
