/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ZodError } from '@kbn/zod/v4';

export const DYNAMIC_VALUE_REGEX = /^\$\{\{\s*\S[\s\S]*\}\}$/;

/**
 * Checks if a value matches the dynamic/templated value pattern ($<something>)
 * Examples: ${{env.USER}}, ${{ref:myVar}}, ${{someVariable}}
 * Pattern: starts with ${{ and ends with }}, and any non-empty string in between
 */
export function isDynamicValue(value: unknown): boolean {
  if (typeof value !== 'string') {
    return false;
  }
  return DYNAMIC_VALUE_REGEX.test(value);
}

export const VARIABLE_VALUE_REGEX = /^\{\{\s*\S[\s\S]*\}\}$/;

/**
 * Checks if a value matches the variable pattern ({{ variable }})
 * Examples: {{ variable }}, {{ variable | filter }}
 * Pattern: starts with {{ and ends with }}, and any non-empty string in between
 */
export function isVariableValue(value: unknown): boolean {
  if (typeof value !== 'string') {
    return false;
  }
  return VARIABLE_VALUE_REGEX.test(value);
}

/**
 * Matches Liquid tags: {% ... %} or {%- ... -%}, single-line or multi-line. The dashes and
 * the padding are already matched by `[^%]*`, so the pattern needs no `-?` / `\s*` around it.
 * Padding it with `\s*` (as an earlier form did) made an unclosed `{%` followed by a
 * whitespace run cubic, because the engine tried every split of the run (CodeQL
 * `js/polynomial-redos`).
 */
export const LIQUID_TAG_VALUE_REGEX = /\{\%[^%]*\%\}/;

/**
 * Checks if a value contains Liquid tag patterns ({% ... %} or {%- ... -%})
 * Examples: {% if condition %}, {%- if condition -%}, multi-line blocks with Liquid tags
 */
export function isLiquidTagValue(value: unknown): boolean {
  if (typeof value !== 'string') {
    return false;
  }
  return LIQUID_TAG_VALUE_REGEX.test(value);
}

/** Whether a value is a template that only renders at run time: `${{ }}`, `{{ }}` or a Liquid tag. */
export function isTemplateValue(value: unknown): boolean {
  return isDynamicValue(value) || isVariableValue(value) || isLiquidTagValue(value);
}

type ValidationIssue = ZodError['issues'][number];

const getValueAtPath = (
  root: unknown,
  path: ReadonlyArray<PropertyKey>
): { found: boolean; value: unknown } => {
  let value = root;
  for (const segment of path) {
    if (value == null || typeof value !== 'object') {
      return { found: false, value: undefined };
    }
    value = (value as Record<PropertyKey, unknown>)[segment];
  }
  return { found: true, value };
};

/**
 * Whether `issue` is only there because a template (see `isTemplateValue`) sits where a concrete
 * value is expected, so it can't be judged before the template renders. The issue path is relative
 * to `root`, the parsed value it points into.
 *
 * Returns true for an issue on a runtime template, whatever its code. That covers a discriminated
 * union that cannot pick a branch: zod reports `invalid_union` on the discriminator with no branch
 * errors.
 *
 * An `invalid_union` issue on a larger object sits on the union's own path, where the value is never
 * a template. Its `errors` hold one list of issues per branch, with paths relative to the union. The
 * union is satisfied when one branch fails on templates alone, so it returns true then. Unions nest,
 * hence the recursion.
 *
 * Trade-off: with non-strict branches, a template in a field that only one branch has can hide a
 * concrete mistake meant for another branch, since the union might still render into the first one.
 * A branch's `.refine()` does not run when a template fails first either.
 */
export function isIssueOnTemplateValue(issue: ValidationIssue, root: unknown): boolean {
  // Admission checks quotas before the workflow renders templates.
  const [section, field, property] = issue.path ?? [];
  if (
    (section === 'triggers' && property === 'quota') ||
    (section === 'settings' && field === 'timezone')
  ) {
    return false;
  }
  // An empty path is the value itself, for example a union nested in a union branch.
  const { found, value } = getValueAtPath(root, issue.path ?? []);
  if (!found) {
    return false;
  }
  if (isTemplateValue(value)) {
    return true;
  }
  return (
    issue.code === 'invalid_union' &&
    (issue.errors ?? []).some(
      (branchIssues) =>
        branchIssues.length > 0 &&
        branchIssues.every((branchIssue) => isIssueOnTemplateValue(branchIssue, value))
    )
  );
}
