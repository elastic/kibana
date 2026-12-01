/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import {
  CONTEXT_ENGINE_DREAMING_WORKFLOW_ID,
  CONTEXT_ENGINE_TRANSCRIPT_DREAMING_BATCH_WORKFLOW_ID,
  CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import { readyManagedWorkflows } from './ready_managed_workflows';

const values = { aiIndexId: 'support', instanceKey: 'support-abc' };
const PARENT = `${CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID}-support-abc`;
const BATCH = `${CONTEXT_ENGINE_TRANSCRIPT_DREAMING_BATCH_WORKFLOW_ID}-support-abc`;

const parentState = (overrides = {}) => ({
  workflowId: PARENT,
  spaceId: 'marketing',
  definitionId: CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID,
  templateValues: values,
  documentVersion: 8,
  ...overrides,
});

describe('readyManagedWorkflows', () => {
  const calls: string[] = [];
  let client: {
    install: jest.Mock;
    ready: jest.Mock;
    listInstalledWorkflowStates: jest.Mock;
  };

  const run = () =>
    readyManagedWorkflows({
      logger: loggingSystemMock.createLogger(),
      getManagedWorkflowsClient: async () => client as any,
    });

  beforeEach(() => {
    calls.length = 0;
    client = {
      install: jest.fn(async () => {
        calls.push('install');
      }),
      ready: jest.fn(async () => {
        calls.push('ready');
      }),
      listInstalledWorkflowStates: jest.fn().mockResolvedValue([]),
    };
  });

  it('installs a missing batch workflow with the values of its parent, then calls ready', async () => {
    client.listInstalledWorkflowStates.mockResolvedValue([parentState()]);

    await run();

    expect(client.install).toHaveBeenCalledWith(
      CONTEXT_ENGINE_TRANSCRIPT_DREAMING_BATCH_WORKFLOW_ID,
      { spaceId: 'marketing', workflowIdSuffix: 'support-abc', values }
    );
    expect(calls).toEqual(['install', 'ready']);
  });

  it('leaves existing batch workflows and other workflows alone', async () => {
    client.listInstalledWorkflowStates.mockResolvedValue([
      parentState(),
      parentState({ workflowId: BATCH, definitionId: 'batch' }),
      parentState({
        workflowId: `${CONTEXT_ENGINE_DREAMING_WORKFLOW_ID}-support-abc`,
        definitionId: CONTEXT_ENGINE_DREAMING_WORKFLOW_ID,
      }),
    ]);

    await run();

    expect(client.install).not.toHaveBeenCalled();
    expect(client.ready).toHaveBeenCalledTimes(1);
  });

  it('matches batch workflows by space', async () => {
    client.listInstalledWorkflowStates.mockResolvedValue([
      parentState(),
      parentState({
        workflowId: BATCH,
        spaceId: 'default',
        definitionId: CONTEXT_ENGINE_TRANSCRIPT_DREAMING_BATCH_WORKFLOW_ID,
      }),
    ]);

    await run();

    expect(client.install).toHaveBeenCalledTimes(1);
  });

  it('still calls ready when an install fails', async () => {
    client.listInstalledWorkflowStates.mockResolvedValue([parentState()]);
    client.install.mockRejectedValue(new Error('boom'));

    await expect(run()).resolves.toBeUndefined();

    expect(client.ready).toHaveBeenCalledTimes(1);
  });

  it('still calls ready when the workflows cannot be listed', async () => {
    client.listInstalledWorkflowStates.mockRejectedValue(new Error('boom'));

    await run();

    expect(client.install).not.toHaveBeenCalled();
    expect(client.ready).toHaveBeenCalledTimes(1);
  });

  it('never throws when ready or the client fails', async () => {
    client.ready.mockRejectedValue(new Error('boom'));
    await expect(run()).resolves.toBeUndefined();

    await expect(
      readyManagedWorkflows({
        logger: loggingSystemMock.createLogger(),
        getManagedWorkflowsClient: async () => {
          throw new Error('unavailable');
        },
      })
    ).resolves.toBeUndefined();
  });
});
