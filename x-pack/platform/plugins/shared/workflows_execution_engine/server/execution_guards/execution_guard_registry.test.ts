/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExecutionGuardRegistry } from './execution_guard_registry';

describe('ExecutionGuardRegistry', () => {
  it('lists registered guards in registration order', () => {
    const registry = new ExecutionGuardRegistry();
    const a = { id: 'a' };
    const b = { id: 'b' };
    registry.register(a);
    registry.register(b);
    expect(registry.list()).toEqual([a, b]);
  });

  it('is empty by default', () => {
    expect(new ExecutionGuardRegistry().list()).toEqual([]);
  });

  it('throws on a duplicate id', () => {
    const registry = new ExecutionGuardRegistry();
    registry.register({ id: 'a' });
    expect(() => registry.register({ id: 'a' })).toThrow(
      'Execution guard "a" is already registered'
    );
  });

  it('throws when the id is empty', () => {
    expect(() => new ExecutionGuardRegistry().register({ id: '' })).toThrow(
      'Execution guard id is required'
    );
  });
});
