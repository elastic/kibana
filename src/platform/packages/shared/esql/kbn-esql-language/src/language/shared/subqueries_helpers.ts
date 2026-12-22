/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { isSubQuery, within, Walker } from '@elastic/esql';
import type { ESQLAstQueryExpression } from '@elastic/esql/types';

/**
 * Finds the innermost subquery containing the cursor position and determines if the query contains subqueries.
 *
 * Example: FROM a, (FROM b, (FROM c | WHERE |))
 *                                        ↑ cursor
 * Returns: { subQuery: ESQLAstQueryExpression for "FROM c | WHERE", queryContainsSubqueries: true }
 */
export function findSubquery(
  queryAst: ESQLAstQueryExpression,
  offset: number,
  queryString?: string
): { subQuery: ESQLAstQueryExpression | null; queryContainsSubqueries: boolean } {
  let subQuery: ESQLAstQueryExpression | null = null;
  let queryContainsSubqueries = false;

  // Check if query contains subqueries while walking the AST
  const allCommands = Walker.commands(queryAst);
  const fromCommands = allCommands.filter(({ name }) => name.toLowerCase() === 'from');
  queryContainsSubqueries = fromCommands.some((cmd) => cmd.args.some((arg) => isSubQuery(arg)));

  Walker.walk(queryAst, {
    visitParens: (node, parent) => {
      const isForkBranch = parent?.type === 'command' && parent.name === 'fork';
      const isNonBinaryRhsSubquery =
        parent?.type === 'function' &&
        !(parent.subtype === 'binary-expression' && parent.args[1] === node);

      if (!isSubQuery(node) || isForkBranch || isNonBinaryRhsSubquery) return;

      // In an unfinished pipeline the parser can omit trailing whitespace from the range.
      const afterLastToken =
        node.incomplete &&
        node.child?.commands?.length > 0 &&
        offset > node.location.max &&
        queryString?.slice(node.location.max + 1, offset).trim() === '';
      if (within(offset, node) || afterLastToken) {
        const candidate = node.child;

        // Skip non-ES|QL subqueries (e.g. PromQL nodes) which don't have commands.
        if (candidate?.commands) {
          subQuery = candidate;
        }
      }
    },
  });

  return { subQuery, queryContainsSubqueries };
}
