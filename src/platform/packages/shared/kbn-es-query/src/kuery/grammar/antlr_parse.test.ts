/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { fromKueryExpression } from '../ast';
import { nodeTypes } from '../node_types';

const isNode = (field: string | null, value: string) =>
  nodeTypes.function.buildNodeWithArgumentNodes('is', [
    nodeTypes.literal.buildNode(field),
    nodeTypes.literal.buildNode(value),
  ]);

describe('KQL parsed with the Elasticsearch ANTLR grammar (POC)', () => {
  // Cases from https://github.com/elastic/kibana/issues/310714 now give the ES|QL KQL() result.
  test.each([
    ['message: connect and ', 'connect and'],
    ['message: connect or ', 'connect or'],
    ['message: (connect and )', 'connect and'],
    ['message: (connect or )', 'connect or'],
    ['message: do\\ not\\ touch', 'do not touch'],
    ['message: do \\not touch', 'do not touch'],
    ['message: \\nothing', 'nothing'],
  ])('%p is parsed like in Elasticsearch', (query, value) => {
    expect(fromKueryExpression(query)).toEqual(isNode('message', value));
  });

  test('AND and OR have the same precedence and group from right to left', () => {
    const [a, b, c] = ['a', 'b', 'c'].map((value) => isNode(null, value));
    expect(fromKueryExpression('a and b or c')).toEqual(
      nodeTypes.function.buildNodeWithArgumentNodes('and', [
        a,
        nodeTypes.function.buildNodeWithArgumentNodes('or', [b, c]),
      ])
    );
  });

  test('unquoted field names cannot contain spaces', () => {
    expect(() => fromKueryExpression('my field: x')).toThrow();
  });

  test('field-less terms are not allowed in nested queries', () => {
    expect(() => fromKueryExpression('n: { a: 1 or foo }')).toThrow();
  });

  test('cursor parsing still uses the peggy grammar', () => {
    const cursor = fromKueryExpression('foo: bar@kuery-cursor@', {
      parseCursor: true,
      cursorSymbol: '@kuery-cursor@',
    });
    expect(cursor).toMatchObject({ type: 'cursor', fieldName: 'foo' });
  });
});
