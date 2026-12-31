/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ReferencePaths } from './reference_operations';
import { addOperation, assertHasOperations, bodySchemaOf } from './reference_operations';

describe('addOperation', () => {
  it('keeps the first operation of a method and path, and does not read the others', () => {
    const paths: ReferencePaths = {};
    const second = jest.fn();
    addOperation(paths, '/items', 'get', () => ({ operationId: 'first' }));
    addOperation(paths, '/items', 'get', second);
    addOperation(paths, '/items', 'post', () => ({ operationId: 'create' }));

    expect(paths).toEqual({
      '/items': { get: { operationId: 'first' }, post: { operationId: 'create' } },
    });
    expect(second).not.toHaveBeenCalled();
  });
});

describe('assertHasOperations', () => {
  it('fails for a reference without operations, and says which', () => {
    expect(() => assertHasOperations(0, 'Example')).toThrow(
      'No operations found in the Example API reference; is the URL its page?'
    );
    expect(() => assertHasOperations(1, 'Example')).not.toThrow();
  });
});

describe('bodySchemaOf', () => {
  it('lists the required fields only when there are some', () => {
    const name = { name: 'name', required: true, schema: { type: 'string' } };
    const size = { name: 'size', required: false, schema: { type: 'integer' } };
    const properties = { name: { type: 'string' }, size: { type: 'integer' } };

    expect(bodySchemaOf([name, size])).toEqual({ type: 'object', properties, required: ['name'] });
    expect(bodySchemaOf([size])).toEqual({ type: 'object', properties: { size: size.schema } });
  });
});
