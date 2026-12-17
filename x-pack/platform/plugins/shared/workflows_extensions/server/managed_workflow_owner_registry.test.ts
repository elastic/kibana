/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ManagedWorkflowOwnerRegistry } from './managed_workflow_owner_registry';

describe('ManagedWorkflowOwnerRegistry', () => {
  const workflow = {
    managed: true,
    managedBy: 'owner-a',
    originManagedWorkflowId: 'managed-definition',
  };

  it('passes the definition ID and execution space only to the workflow owner', async () => {
    const registry = new ManagedWorkflowOwnerRegistry();
    const ownerCheck = jest.fn().mockResolvedValue(false);
    const otherOwnerCheck = jest.fn().mockResolvedValue(true);
    registry.register('owner-a', ownerCheck);
    registry.register('owner-b', otherOwnerCheck);

    await expect(registry.canStartExecution(workflow, 'test-space')).resolves.toBe(false);
    expect(ownerCheck).toHaveBeenCalledWith({
      definitionId: 'managed-definition',
      spaceId: 'test-space',
    });
    expect(otherOwnerCheck).not.toHaveBeenCalled();
  });

  it.each([
    { managed: false },
    { managedBy: undefined },
    { managedBy: 'unregistered' },
    { managedBy: 'owner-without-check' },
    { originManagedWorkflowId: undefined },
  ])('allows workflows with no applicable owner check (%j)', async (fields) => {
    const registry = new ManagedWorkflowOwnerRegistry();
    const ownerCheck = jest.fn().mockResolvedValue(false);
    registry.register('owner-a', ownerCheck);
    registry.register('owner-without-check');

    await expect(
      registry.canStartExecution({ ...workflow, ...fields }, 'test-space')
    ).resolves.toBe(true);
    expect(ownerCheck).not.toHaveBeenCalled();
  });

  it('lists every owner and prevents a duplicate registration from replacing its check', async () => {
    const registry = new ManagedWorkflowOwnerRegistry();
    registry.register('owner-a', async () => false);
    registry.register('owner-without-check');

    expect(() => registry.register('owner-a')).toThrow('already registered');
    expect(registry.listOwnerIds()).toEqual(['owner-a', 'owner-without-check']);
    await expect(registry.canStartExecution(workflow, 'test-space')).resolves.toBe(false);
  });
});
