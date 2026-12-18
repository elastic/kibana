/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { operationLabel, operationOfLabel, sameOperation } from './matched_operation';

describe('operationLabel', () => {
  it('names the source when there is one', () => {
    expect(operationLabel({ source: 'v1', method: 'get', path: '/items/{id}' })).toBe(
      'v1 GET /items/{id}'
    );
    expect(operationLabel({ method: 'query', path: 'boards' })).toBe('QUERY boards');
  });
});

describe('operationOfLabel', () => {
  it('reads back the operation a label names', () => {
    const operations = [
      { source: 'v1', method: 'get', path: '/items/{id}' },
      { method: 'post', path: '/items' },
    ];

    expect(operations.map((operation) => operationOfLabel(operationLabel(operation)))).toEqual(
      operations
    );
  });

  it('reads nothing from text that is not a label', () => {
    expect(operationOfLabel('items')).toBeUndefined();
    expect(operationOfLabel('a b c d')).toBeUndefined();
  });
});

describe('sameOperation', () => {
  const operation = { source: 'v1', method: 'get', path: '/items' };

  it('compares methods in any case', () => {
    expect(sameOperation({ ...operation, method: 'GET' }, operation)).toBe(true);
    expect(sameOperation({ ...operation, method: 'post' }, operation)).toBe(false);
  });

  it('takes a side without a source to match every source', () => {
    expect(sameOperation({ method: 'get', path: '/items' }, operation)).toBe(true);
    expect(sameOperation(operation, { method: 'get', path: '/items' })).toBe(true);
    expect(sameOperation({ ...operation, source: 'v2' }, operation)).toBe(false);
  });

  it('compares path templates exactly', () => {
    expect(sameOperation({ ...operation, path: '/items/{id}' }, operation)).toBe(false);
  });
});
