/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { NIGHTSHIFT_INVESTIGATION_FAILURE_SWEEP_WORKFLOW_ID } from '@kbn/workflows/managed';
import { createEnsureFailureSweep, createRepairFailureSweep } from './ensure_failure_sweep';

const WORKFLOW_ID = `${NIGHTSHIFT_INVESTIGATION_FAILURE_SWEEP_WORKFLOW_ID}-ops`;

const setup = () => {
  const request = httpServerMock.createKibanaRequest();
  const getWorkflow = jest.fn().mockResolvedValue({ enabled: true });
  const management = { getClient: jest.fn(() => ({ getWorkflow })), updateWorkflow: jest.fn() };
  const install = jest.fn();
  const logger = loggerMock.create();
  const deps = {
    getWorkflowsManagement: () => ({ management }) as never,
    getManagedWorkflowsClient: async () => ({ install }) as never,
  };
  const ensure = createEnsureFailureSweep({ ...deps, logger });
  const repair = createRepairFailureSweep(deps);
  return { request, getWorkflow, management, install, logger, ensure, repair };
};

describe('ensure investigation failure sweep', () => {
  it('installs a disabled per-space copy, then schedules it using the enabling request', async () => {
    const { request, getWorkflow, management, install, ensure } = setup();
    getWorkflow.mockResolvedValueOnce(null).mockResolvedValueOnce({ enabled: false });
    await ensure(request, 'ops');
    expect(install).toHaveBeenCalledWith(NIGHTSHIFT_INVESTIGATION_FAILURE_SWEEP_WORKFLOW_ID, {
      spaceId: 'ops',
      workflowIdSuffix: 'ops',
    });
    expect(management.updateWorkflow).toHaveBeenCalledWith(
      `${NIGHTSHIFT_INVESTIGATION_FAILURE_SWEEP_WORKFLOW_ID}-ops`,
      { enabled: true },
      'ops',
      request
    );
  });
  it('preserves an enabled scheduler identity', async () => {
    const { request, management, install, ensure } = setup();
    await ensure(request, 'ops');
    expect(management.getClient).toHaveBeenCalledWith(request);
    expect(install).not.toHaveBeenCalled();
    expect(management.updateWorkflow).not.toHaveBeenCalled();
  });
  it('rolls a failed enable back to disabled, so a later call schedules it again', async () => {
    const { request, getWorkflow, management, logger, ensure } = setup();
    getWorkflow.mockResolvedValue({ enabled: false });
    management.updateWorkflow.mockRejectedValueOnce(new Error('API key grant not supported'));
    await expect(ensure(request, 'ops')).resolves.toBeUndefined();
    expect(management.updateWorkflow.mock.calls).toEqual([
      [WORKFLOW_ID, { enabled: true }, 'ops', request],
      [WORKFLOW_ID, { enabled: false }, 'ops', request],
    ]);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('API key grant not supported')
    );
  });
  it('reports both errors when the rollback also fails', async () => {
    const { request, getWorkflow, management, logger, ensure } = setup();
    getWorkflow.mockResolvedValue({ enabled: false });
    management.updateWorkflow
      .mockRejectedValueOnce(new Error('API key grant not supported'))
      .mockRejectedValueOnce(new Error('Version conflict'));
    await ensure(request, 'ops');
    const [[message]] = logger.warn.mock.calls;
    expect(message).toContain('API key grant not supported');
    expect(message).toContain('Version conflict');
  });
  it('logs denied installation without failing investigation creation', async () => {
    const { request, getWorkflow, logger, ensure } = setup();
    getWorkflow.mockRejectedValue(new Error('Access denied'));
    await expect(ensure(request, 'ops')).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('Access denied'));
  });

  describe('repair', () => {
    it('saves an enabled sweep as enabled as the caller, without turning it off', async () => {
      const { request, management, install, repair } = setup();
      await repair(request, 'ops');
      expect(install).not.toHaveBeenCalled();
      expect(management.updateWorkflow.mock.calls).toEqual([
        [WORKFLOW_ID, { enabled: true }, 'ops', request],
      ]);
    });
    it('rethrows a failure to reschedule an enabled sweep, leaving it enabled', async () => {
      const { request, management, repair } = setup();
      management.updateWorkflow.mockRejectedValueOnce(new Error('no key'));
      await expect(repair(request, 'ops')).rejects.toThrow('no key');
      expect(management.updateWorkflow.mock.calls).toEqual([
        [WORKFLOW_ID, { enabled: true }, 'ops', request],
      ]);
    });
    it('rethrows a failure to enable a disabled sweep, rolling it back to disabled', async () => {
      const { request, getWorkflow, management, repair } = setup();
      getWorkflow.mockResolvedValue({ enabled: false });
      management.updateWorkflow.mockRejectedValueOnce(new Error('no key'));
      await expect(repair(request, 'ops')).rejects.toThrow('no key');
      expect(management.updateWorkflow).toHaveBeenLastCalledWith(
        WORKFLOW_ID,
        { enabled: false },
        'ops',
        request
      );
    });
  });
});
