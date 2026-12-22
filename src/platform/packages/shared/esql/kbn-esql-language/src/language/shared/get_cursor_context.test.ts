/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { EDITOR_MARKER } from '../../commands/definitions/constants';
import {
  correctQuerySyntax,
  isMarkerNode,
  removeAutocompleteMarkers,
} from '../../commands/definitions/utils/ast';
import type { ESQLAstItem } from '@elastic/esql/types';
import { Parser, Walker } from '@elastic/esql';
import { getCursorContext } from './get_cursor_context';

const assertMarkerRemoved = (_query: string) => {
  const query = correctQuerySyntax(_query);
  if (!query.includes(EDITOR_MARKER)) {
    throw new Error(`Query does not contain marker: ${query}`);
  }

  const { root } = Parser.parse(query);
  const normalizedRoot = removeAutocompleteMarkers(root);
  const result = getCursorContext(query, normalizedRoot, _query.length);

  if (!result.command) {
    throw new Error(`No command found in AST for query: ${query}`);
  }

  Walker.walk(result.command, {
    visitAny(node) {
      if (isMarkerNode(node as ESQLAstItem)) {
        throw new Error(`Marker node found in AST for query: ${query}`);
      }
    },
  });
};

describe('subquery cursor containment', () => {
  it.each([
    ['FROM (ROW k = 1 ', true],
    ['FROM (FROM logs | WHERE ', true],
    ['FROM (ROW k = 1) ', false],
    ['LET x =', false],
  ] as const)('resolves the cursor at the end of "%s"', (query, expected) => {
    const { root } = Parser.parse(query);
    expect(getCursorContext(query, root, query.length).isCursorInSubquery).toBe(expected);
  });
});

describe('it should remove marker nodes from the AST', () => {
  it('should remove marker', () => {
    // FROM command with binary operator
    assertMarkerRemoved(`FROM employees | WHERE age > `);
    assertMarkerRemoved(`FROM employees | WHERE salary = `);
    assertMarkerRemoved(`FROM employees | WHERE name != `);
    assertMarkerRemoved(`FROM employees | WHERE status IN `);
    assertMarkerRemoved(`FROM employees | WHERE status NOT IN `);
    assertMarkerRemoved(`FROM employees | WHERE age >= `);
    assertMarkerRemoved(`FROM employees | WHERE age <= `);
    assertMarkerRemoved(`FROM employees | WHERE name LIKE `);
    assertMarkerRemoved(`FROM employees | WHERE id AS `);
    assertMarkerRemoved(`FROM employees | WHERE id AND `);
    assertMarkerRemoved(`FROM employees | WHERE id OR `);

    // FROM command with comma (incomplete argument list)
    assertMarkerRemoved(`FROM employees | STATS avg(salary), `);
    assertMarkerRemoved(`FROM employees | STATS max(salary), `);
    assertMarkerRemoved(`FROM employees | STATS min(salary), `);
    assertMarkerRemoved(`FROM employees | STATS count(*), `);
    assertMarkerRemoved(`FROM employees | KEEP name, `);
    assertMarkerRemoved(`FROM employees | SORT age, `);
    assertMarkerRemoved(`FROM employees | EVAL bonus = salary * 0.1, `);

    // ROW command with comma
    assertMarkerRemoved(`ROW a = 1, `);
    assertMarkerRemoved(`ROW a = 1, b = 2, `);

    // ROW command with binary operator
    assertMarkerRemoved(`ROW a = 1 + `);
    assertMarkerRemoved(`ROW a = b - `);
    assertMarkerRemoved(`ROW a = b * `);
    assertMarkerRemoved(`ROW a = b / `);
    assertMarkerRemoved(`ROW a = b % `);

    // EVAL command with binary operator and comma
    assertMarkerRemoved(`FROM employees | EVAL total = salary + `);
    assertMarkerRemoved(`FROM employees | EVAL total = salary + bonus, `);
    assertMarkerRemoved(`FROM employees | EVAL total = ROUND(salary, `);

    // STATS command with binary operator and comma
    assertMarkerRemoved(`FROM employees | STATS avg(salary), `);

    // KEEP command with comma
    assertMarkerRemoved(`FROM employees | KEEP name, `);

    // SORT command with comma
    assertMarkerRemoved(`FROM employees | SORT age, `);

    // WHERE tuple list with trailing comma
    assertMarkerRemoved(`FROM employees | WHERE age IN (1, `);
  });

  it('removes marker from right-side of assignment', () => {
    assertMarkerRemoved(`FROM employees | EVAL total = `);
    assertMarkerRemoved(`ROW total = `);
  });
});
