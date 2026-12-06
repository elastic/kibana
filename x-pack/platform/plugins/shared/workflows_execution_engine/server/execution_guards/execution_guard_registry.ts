/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ExecutionGuard } from './types';

export class ExecutionGuardRegistry {
  private readonly guards = new Map<string, ExecutionGuard>();

  public register(guard: ExecutionGuard): void {
    if (!guard.id) {
      throw new Error('Execution guard id is required');
    }
    if (this.guards.has(guard.id)) {
      throw new Error(`Execution guard "${guard.id}" is already registered`);
    }
    this.guards.set(guard.id, guard);
  }

  public list(): ExecutionGuard[] {
    return Array.from(this.guards.values());
  }
}
