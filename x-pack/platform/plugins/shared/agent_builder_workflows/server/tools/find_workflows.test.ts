/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core-http-server';
import { loggerMock } from '@kbn/logging-mocks';
import { findWorkflowsTool } from './find_workflows';

const mockWorkflow = {
  id: 'workflow-1',
  name: 'Alert triage',
  description: 'Triage new alerts',
  enabled: true,
  valid: true,
  tags: ['triage'],
  createdAt: '2026-01-01T00:00:00Z',
  definition: {
    name: 'Alert triage',
    triggers: [
      {
        type: 'manual',
        inputs: [{ name: 'alertId', type: 'string', required: true }],
      },
      { type: 'alert' },
    ],
    steps: [],
  },
};

const createWorkflowsManagement = (results: unknown[] = [mockWorkflow]) => ({
  management: {
    isWorkflowsAvailable: true,
    getWorkflows: jest.fn().mockResolvedValue({
      results,
      total: results.length,
      page: 1,
      size: 20,
    }),
  },
});

// Privileges in check order: workflow read, then managed workflow read (only with includeManaged).
const createSecurity = (privileges: boolean[]) => {
  const atSpace = jest.fn();
  privileges.forEach((hasAllRequested) => atSpace.mockResolvedValueOnce({ hasAllRequested }));
  return {
    authz: {
      actions: { api: { get: jest.fn((priv: string) => `api:${priv}`) } },
      checkPrivilegesWithRequest: jest.fn().mockReturnValue({ atSpace }),
    },
  };
};

const logger = loggerMock.create();

const buildTool = (
  wm: ReturnType<typeof createWorkflowsManagement>,
  privileges: boolean[] = [true]
) =>
  findWorkflowsTool({
    workflowsManagement: wm as any,
    getSecurity: () => createSecurity(privileges) as any,
    logger,
  });

const mockContext = {
  spaceId: 'default',
  request: {} as KibanaRequest,
};

describe('findWorkflowsTool', () => {
  it('searches unmanaged workflows with defaults when no params are provided', async () => {
    const wm = createWorkflowsManagement();
    await buildTool(wm).handler({}, mockContext as any);

    expect(wm.management.getWorkflows).toHaveBeenCalledWith(
      {
        query: undefined,
        tags: undefined,
        enabled: undefined,
        managedFilter: 'unmanaged',
        size: 20,
        page: 1,
      },
      'default',
      { request: mockContext.request }
    );
  });

  it('forwards query, tags, enabled, size, and page', async () => {
    const wm = createWorkflowsManagement();
    await buildTool(wm).handler(
      { query: '  alert triage ', tags: ['triage'], enabled: true, size: 5, page: 2 },
      mockContext as any
    );

    expect(wm.management.getWorkflows).toHaveBeenCalledWith(
      expect.objectContaining({
        query: 'alert triage',
        tags: ['triage'],
        enabled: [true],
        size: 5,
        page: 2,
      }),
      'default',
      { request: mockContext.request }
    );
  });

  it('excludes managed workflows by default, even when the user can read them', async () => {
    const wm = createWorkflowsManagement();
    await buildTool(wm, [true, true]).handler({}, mockContext as any);

    expect(wm.management.getWorkflows).toHaveBeenCalledWith(
      expect.objectContaining({ managedFilter: 'unmanaged' }),
      'default',
      { request: mockContext.request }
    );
  });

  it('includes managed workflows with includeManaged when the user can read them', async () => {
    const wm = createWorkflowsManagement();
    await buildTool(wm, [true, true]).handler({ includeManaged: true }, mockContext as any);

    expect(wm.management.getWorkflows).toHaveBeenCalledWith(
      expect.objectContaining({ managedFilter: 'all' }),
      'default',
      { request: mockContext.request }
    );
  });

  it('returns an error with includeManaged when the user cannot read managed workflows', async () => {
    const wm = createWorkflowsManagement();
    const result = await buildTool(wm, [true, false]).handler(
      { includeManaged: true },
      mockContext as any
    );

    expect(wm.management.getWorkflows).not.toHaveBeenCalled();
    expect((result as any).results[0].type).toBe('error');
  });

  it('returns plain ids, trigger types, and the inputs JSON schema', async () => {
    const result = await buildTool(createWorkflowsManagement()).handler({}, mockContext as any);
    const { data } = (result as any).results[0];

    expect(data.total).toBe(1);
    expect(data.workflows).toEqual([
      expect.objectContaining({
        id: 'workflow-1',
        name: 'Alert triage',
        description: 'Triage new alerts',
        enabled: true,
        valid: true,
        managed: false,
        tags: ['triage'],
        triggers: ['manual', 'alert'],
      }),
    ]);
    expect(data.workflows[0].inputs).toEqual(
      expect.objectContaining({
        properties: expect.objectContaining({ alertId: expect.any(Object) }),
        required: ['alertId'],
      })
    );
  });

  it('returns an error and does not search when the user cannot read workflows', async () => {
    const wm = createWorkflowsManagement();
    const result = await buildTool(wm, [false]).handler({}, mockContext as any);

    expect(wm.management.getWorkflows).not.toHaveBeenCalled();
    expect((result as any).results[0].type).toBe('error');
  });

  it('logs the search error and returns a generic error result', async () => {
    const wm = createWorkflowsManagement();
    wm.management.getWorkflows.mockRejectedValueOnce(new Error('index [.workflows-x] boom'));
    const result = await buildTool(wm).handler({}, mockContext as any);

    expect((result as any).results[0]).toEqual(
      expect.objectContaining({
        type: 'error',
        data: expect.objectContaining({ message: 'Failed to find workflows. Try again later.' }),
      })
    );
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('.workflows-x'));
  });

  describe('availability', () => {
    it('is available when Workflows is available', async () => {
      const tool = buildTool(createWorkflowsManagement());
      expect(await tool.availability!.handler({} as any)).toEqual({ status: 'available' });
    });

    it('is unavailable when Workflows is not available', async () => {
      const wm = createWorkflowsManagement();
      wm.management.isWorkflowsAvailable = false;
      expect(await buildTool(wm).availability!.handler({} as any)).toEqual(
        expect.objectContaining({ status: 'unavailable' })
      );
    });
  });
});
