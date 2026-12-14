/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getReasonTemplateReferences } from './parse_reason_template';
import { REASON_RULE_VARIABLES } from './reason_template_variables';

const RULE_FIELDS = new Set(REASON_RULE_VARIABLES.map(({ expression }) => expression.slice(5)));

// A path is known when it names a column (`host.name`), an object that groups columns (`host`), or
// a property of a column value (`tags.0`, where `tags` is a column).
const isKnownColumnPath = (path: string, columnNames: readonly string[]): boolean =>
  columnNames.some(
    (name) => name === path || name.startsWith(`${path}.`) || path.startsWith(`${name}.`)
  );

/**
 * Lists the variables of a template that will render empty, as written in the template. The
 * context has two namespaces, `data` (the query columns) and `rule` (see `REASON_RULE_VARIABLES`),
 * so anything else is unknown. `data.*` is only checked when the columns are known, because
 * otherwise nothing can be said about them.
 */
export const findUnknownVariables = (
  template: string,
  columnNames: readonly string[]
): string[] => {
  const unknown = getReasonTemplateReferences(template)
    .filter(({ root, path }) => {
      if (root === 'data') {
        return path !== '' && columnNames.length > 0 && !isKnownColumnPath(path, columnNames);
      }
      if (root === 'rule') {
        return path !== '' && !RULE_FIELDS.has(path.split('.')[0]);
      }
      return true;
    })
    .map(({ root, path }) => (path === '' ? root : `${root}.${path}`));
  return [...new Set(unknown)];
};
