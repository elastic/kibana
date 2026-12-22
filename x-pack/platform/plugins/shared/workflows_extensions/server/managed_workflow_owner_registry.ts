/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CanStartManagedWorkflowExecution, ManagedWorkflowExecutionSubject } from './types';

export class ManagedWorkflowOwnerRegistry {
  private readonly canStartExecutionByOwnerId = new Map<
    string,
    CanStartManagedWorkflowExecution | undefined
  >();

  register(pluginId: string, canStartExecution?: CanStartManagedWorkflowExecution): void {
    if (!pluginId) {
      throw new Error('pluginId is required to register managed workflow owner');
    }
    if (this.canStartExecutionByOwnerId.has(pluginId)) {
      throw new Error(`Managed workflow owner '${pluginId}' is already registered`);
    }
    this.canStartExecutionByOwnerId.set(pluginId, canStartExecution);
  }

  listOwnerIds(): string[] {
    return [...this.canStartExecutionByOwnerId.keys()];
  }

  async canStartExecution(
    { managed, managedBy, originManagedWorkflowId }: ManagedWorkflowExecutionSubject,
    spaceId: string
  ): Promise<boolean> {
    if (managed !== true || !managedBy || !originManagedWorkflowId) {
      return true;
    }
    return (
      this.canStartExecutionByOwnerId.get(managedBy)?.({
        definitionId: originManagedWorkflowId,
        spaceId,
      }) ?? true
    );
  }
}
