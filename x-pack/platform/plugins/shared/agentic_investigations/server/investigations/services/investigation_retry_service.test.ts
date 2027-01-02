/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import type { ConversationPublicClient } from '@kbn/agent-builder-server';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import { INVESTIGATION_TEMPLATE_ID } from '../../../common/escalations/constants';
import { WrongTemplateError } from '../../assignments/assignments_service';
import { InvestigationRetryService } from './investigation_retry_service';

const request = httpServerMock.createKibanaRequest();

const setup = ({
  templateId = INVESTIGATION_TEMPLATE_ID as string,
  runStatus = 'failed' as 'failed' | 'incomplete' | null,
  executionIds = ['exec-1'] as string[] | null,
  execution = {
    workflowId: 'wf-1',
    context: { event: { alerts: ['a'] }, inputs: { depth: 2 }, metadata: { origin: 'az' } },
  } as Record<string, unknown> | null,
  workflow = {
    id: 'wf-1',
    enabled: true,
    valid: true,
    definition: { name: 'wf' },
    yaml: '',
  } as Record<string, unknown> | null,
  withManagement = true,
  newExecutionId = 'exec-2',
} = {}) => {
  const client = {
    get: jest.fn().mockResolvedValue({
      id: 'conv-1',
      template_id: templateId,
      metadata: { workflow_execution_ids: executionIds ?? undefined },
    }),
    patchMetadata: jest.fn().mockResolvedValue(undefined),
  };
  const management = {
    getWorkflowExecution: jest.fn().mockResolvedValue(execution),
    getWorkflow: jest.fn().mockResolvedValue(workflow),
    runWorkflow: jest.fn().mockResolvedValue(newExecutionId),
  };
  const inProgress = {
    findRunStatuses: jest.fn().mockResolvedValue(new Map(runStatus ? [['conv-1', runStatus]] : [])),
  };
  const service = new InvestigationRetryService({
    getConversationClient: async () => client as unknown as ConversationPublicClient,
    getWorkflowsManagement: () =>
      withManagement
        ? (management as unknown as WorkflowsServerPluginSetup['management'])
        : undefined,
    getSpaceId: () => 'default',
    inProgress,
  });
  return { service, client, management, inProgress };
};

const expectBoom = async (promise: Promise<unknown>, statusCode: number) => {
  const error = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown
  );
  expect(Boom.isBoom(error) && error.output.statusCode).toBe(statusCode);
};

describe('InvestigationRetryService', () => {
  it('runs the workflow of the latest run again with its inputs and records the new run', async () => {
    const { service, client, management } = setup();

    const result = await service.retry(request, 'conv-1');

    expect(management.getWorkflowExecution).toHaveBeenCalledWith('exec-1', 'default', {
      includeInput: true,
      omitStepExecutions: true,
      request,
    });
    expect(management.runWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'wf-1' }),
      'default',
      { depth: 2, event: { alerts: ['a'] } },
      request,
      'investigation_retry',
      { origin: 'az' }
    );
    expect(client.patchMetadata).toHaveBeenCalledWith(
      'conv-1',
      { workflow_execution_ids: ['exec-1', 'exec-2'] },
      { access: 'converse' }
    );
    expect(result).toEqual({ conversation_id: 'conv-1', workflow_execution_id: 'exec-2' });
  });

  it('retries an incomplete investigation too', async () => {
    const { service, management } = setup({ runStatus: 'incomplete' });

    await service.retry(request, 'conv-1');

    expect(management.runWorkflow).toHaveBeenCalled();
  });

  it('does not record a run the workflow already recorded', async () => {
    const { service, client } = setup({ executionIds: ['exec-1', 'exec-2'] });

    await service.retry(request, 'conv-1');

    expect(client.patchMetadata).not.toHaveBeenCalled();
  });

  it('refuses an investigation that did not fail', async () => {
    const { service, management } = setup({ runStatus: null });

    await expectBoom(service.retry(request, 'conv-1'), 409);
    expect(management.runWorkflow).not.toHaveBeenCalled();
  });

  it('refuses an investigation without a run', async () => {
    const { service } = setup({ executionIds: null });

    await expectBoom(service.retry(request, 'conv-1'), 409);
  });

  it('refuses when the failed run or its workflow is gone, disabled or invalid', async () => {
    await expectBoom(setup({ execution: null }).service.retry(request, 'conv-1'), 409);
    await expectBoom(setup({ workflow: null }).service.retry(request, 'conv-1'), 409);
    await expectBoom(
      setup({ workflow: { id: 'wf-1', enabled: false, valid: true } }).service.retry(
        request,
        'conv-1'
      ),
      409
    );
  });

  it('does not touch a conversation that is not an investigation', async () => {
    const { service, management } = setup({ templateId: 'other' });

    await expect(service.retry(request, 'conv-1')).rejects.toBeInstanceOf(WrongTemplateError);
    expect(management.runWorkflow).not.toHaveBeenCalled();
  });

  it('is unavailable without the workflows plugin', async () => {
    const { service } = setup({ withManagement: false });

    await expectBoom(service.retry(request, 'conv-1'), 503);
  });
});
