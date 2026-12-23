/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { INTERNAL_TEST_WORKFLOW_ID } from '@kbn/workflows/server';
import { checkManagedWorkflowStart } from './check_managed_workflow_start';

describe('checkManagedWorkflowStart', () => {
  const workflow = {
    managed: true,
    managedBy: 'owner',
    originManagedWorkflowId: 'definition',
  };
  const spaceId = 'space-a';

  it('checks each scheduled tick so a paused schedule can resume', async () => {
    const extensions = {
      canStartManagedWorkflow: jest.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true),
    };
    const tick = () =>
      checkManagedWorkflowStart(extensions, spaceId, { source: 'scheduled', workflow });

    await expect(tick()).resolves.toBe(false);
    await expect(tick()).resolves.toBe(true);
  });

  it('uses the stored owner for a request even when the caller omits it', async () => {
    const extensions = { canStartManagedWorkflow: jest.fn().mockResolvedValue(false) };
    await expect(
      checkManagedWorkflowStart(extensions, spaceId, {
        source: 'request',
        workflow: {},
        storedWorkflow: workflow,
      })
    ).rejects.toMatchObject({
      output: { statusCode: 409 },
      message: expect.stringContaining('"owner"'),
    });
    expect(extensions.canStartManagedWorkflow).toHaveBeenCalledWith(workflow, spaceId);
  });

  it('checks the supplied owner for a full test without a stored workflow', async () => {
    const extensions = { canStartManagedWorkflow: jest.fn().mockResolvedValue(false) };
    await expect(
      checkManagedWorkflowStart(extensions, spaceId, {
        source: 'request',
        workflow,
        storedWorkflow: null,
      })
    ).rejects.toMatchObject({ output: { statusCode: 409 } });
    expect(extensions.canStartManagedWorkflow).toHaveBeenCalledWith(workflow, spaceId);
  });

  it('uses the saved owner for a step test without adding it to the test workflow', async () => {
    const extensions = { canStartManagedWorkflow: jest.fn().mockResolvedValue(true) };
    const workflowRepository = { getWorkflow: jest.fn().mockResolvedValue(workflow) };
    const stepTest = { id: 'saved' };
    await checkManagedWorkflowStart(extensions, spaceId, {
      source: 'stepTest',
      workflow: stepTest,
      workflowRepository,
    });
    expect(workflowRepository.getWorkflow).toHaveBeenCalledWith('saved', spaceId, {
      includeGlobal: true,
    });
    expect(extensions.canStartManagedWorkflow).toHaveBeenCalledWith(workflow, spaceId);
    expect(stepTest).toEqual({ id: 'saved' });
  });

  it('skips the lookup and owner check for an unsaved step test', async () => {
    const extensions = { canStartManagedWorkflow: jest.fn() };
    const workflowRepository = { getWorkflow: jest.fn() };
    await checkManagedWorkflowStart(extensions, spaceId, {
      source: 'stepTest',
      workflow: { id: INTERNAL_TEST_WORKFLOW_ID },
      workflowRepository,
    });
    expect(workflowRepository.getWorkflow).not.toHaveBeenCalled();
    expect(extensions.canStartManagedWorkflow).not.toHaveBeenCalled();
  });

  it.each(['scheduled', 'request'] as const)(
    'propagates owner errors for a %s start',
    async (source) => {
      const error = new Error('Owner unavailable');
      const extensions = { canStartManagedWorkflow: jest.fn().mockRejectedValue(error) };
      await expect(
        checkManagedWorkflowStart(extensions, spaceId, {
          source,
          workflow,
          storedWorkflow: workflow,
        })
      ).rejects.toBe(error);
    }
  );
});
