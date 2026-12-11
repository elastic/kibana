/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { fromKueryExpression } from './ast';
import { nodeTypes } from './node_types';

describe('kql syntax errors', () => {
  it('should throw an error for a field query missing a value', () => {
    expect(() => {
      fromKueryExpression('response:');
    }).toThrow("no viable alternative at input 'response:'");
  });

  it('should treat a trailing OR as part of the field value', () => {
    expect(fromKueryExpression('response:200 or ')).toEqual(
      nodeTypes.function.buildNode('is', 'response', '200 or')
    );
  });

  it('should treat a trailing OR in a value list as part of the field value', () => {
    expect(fromKueryExpression('response:(200 or )')).toEqual(
      nodeTypes.function.buildNode('is', 'response', '200 or')
    );
  });

  it('should throw an error for unbalanced quotes', () => {
    expect(() => {
      fromKueryExpression('foo:"ba ');
    }).toThrow("token recognition error at: '\"ba '");
  });

  it('should throw an error for unescaped quotes in a quoted string', () => {
    expect(() => {
      fromKueryExpression('foo:"ba "r"');
    }).toThrow("token recognition error at: '\"'");
  });

  it('should throw an error for unescaped special characters in literals', () => {
    expect(() => {
      fromKueryExpression('foo:ba:r');
    }).toThrow("mismatched input ':' expecting <EOF>");
  });

  it('should throw an error for range queries missing a value', () => {
    expect(() => {
      fromKueryExpression('foo > ');
    }).toThrow("mismatched input '<EOF>' expecting {UNQUOTED_LITERAL, QUOTED_STRING, WILDCARD}");
  });

  it('should throw an error for range queries missing a field', () => {
    expect(() => {
      fromKueryExpression('< 1000');
    }).toThrow("extraneous input '<' expecting");
  });
});
