/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReasonTemplateRange } from './parse_reason_template';
import { getReasonTemplateReferences } from './parse_reason_template';
import { REASON_RULE_VARIABLES } from './reason_template_variables';

const RULE_FIELDS = new Set(REASON_RULE_VARIABLES.map(({ expression }) => expression.slice(5)));

/** Why a variable is unknown: not a query column, not a rule field, or not in a known namespace. */
export type UnknownVariableKind = 'column' | 'ruleField' | 'namespace';

export interface UnknownVariable {
  name: string;
  kind: UnknownVariableKind;
  range: ReasonTemplateRange;
}

// A path is known when it names a column (`host.name`), an object that groups columns (`host`), or
// a property of a column value (`tags.0`, where `tags` is a column).
const isKnownColumnPath = (path: string, columnNames: readonly string[]): boolean =>
  columnNames.some(
    (name) => name === path || name.startsWith(`${path}.`) || path.startsWith(`${name}.`)
  );

const getKind = (
  root: string,
  path: string,
  columnNames: readonly string[]
): UnknownVariableKind | undefined => {
  if (root === 'data') {
    return path !== '' && columnNames.length > 0 && !isKnownColumnPath(path, columnNames)
      ? 'column'
      : undefined;
  }
  if (root === 'rule') {
    return path !== '' && !RULE_FIELDS.has(path.split('.')[0]) ? 'ruleField' : undefined;
  }
  return 'namespace';
};

/**
 * Lists every place where the template reads a variable that will render empty, in the order they
 * appear. The context has two namespaces, `data` (the query columns) and `rule` (see
 * `REASON_RULE_VARIABLES`), so anything else is unknown. `data.*` is only checked when the columns
 * are known.
 */
export const findUnknownVariables = (
  template: string,
  columnNames: readonly string[]
): UnknownVariable[] =>
  getReasonTemplateReferences(template).flatMap(({ root, path, range }) => {
    const kind = getKind(root, path, columnNames);
    return kind ? [{ name: path === '' ? root : `${root}.${path}`, kind, range }] : [];
  });
