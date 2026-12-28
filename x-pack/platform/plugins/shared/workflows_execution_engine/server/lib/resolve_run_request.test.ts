/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import type { WorkflowExecutionEngineModel } from '@kbn/workflows';
import { resolveRunRequest } from './resolve_run_request';

const workflowWith = (runAs?: string): WorkflowExecutionEngineModel => ({
  id: 'workflow-1',
  name: 'Workflow',
  enabled: true,
  definition: {
    name: 'Workflow',
    version: '1',
    enabled: true,
    triggers: [],
    steps: [],
    ...(runAs ? { settings: { run_as: runAs } } : {}),
  },
  yaml: 'name: Workflow',
  isTestRun: false,
});

describe('resolveRunRequest', () => {
  const starterRequest = httpServerMock.createKibanaRequest();

  it('runs a workflow without run_as with the starter, as the starter', async () => {
    const result = await resolveRunRequest({ starterRequest, workflow: workflowWith() });

    expect(result).toEqual({ starterRequest, runRequest: starterRequest });
  });

  it.each(['owner', 'initiator'])('refuses %s even with an inherited account', async (mode) => {
    await expect(
      resolveRunRequest({
        starterRequest,
        workflow: workflowWith(` ${mode.toUpperCase()} `),
        inheritedIdentity: {
          type: 'service_account',
          id: 'kibana/parent',
          inheritedFrom: { workloadId: 'parent-workflow' },
        },
      })
    ).rejects.toThrow(`Run as ${mode} isn't supported on this path yet.`);
  });

  it('starts a service account run with the starter, acting as the service account', async () => {
    const result = await resolveRunRequest({
      starterRequest,
      workflow: workflowWith('kibana/runner'),
    });

    expect(result.starterRequest).toBe(starterRequest);
    expect(result.runRequest).toBe(starterRequest);
    expect(result.effectiveIdentity).toEqual({ type: 'service_account', id: 'kibana/runner' });
  });

  it('prefers the identity inherited from the parent over settings.run_as', async () => {
    const inheritedIdentity = {
      type: 'service_account' as const,
      id: 'kibana/parent',
      inheritedFrom: { workloadId: 'parent-workflow' },
    };

    const result = await resolveRunRequest({
      starterRequest,
      workflow: workflowWith('kibana/runner'),
      inheritedIdentity,
    });

    expect(result.effectiveIdentity).toEqual(inheritedIdentity);
  });

  it.each(['owner', 'initiator', 'OWNER'])(
    'refuses reserved user run_as mode "%s" even when inheritedIdentity is provided',
    async (runAs) => {
      const inheritedIdentity = {
        type: 'service_account' as const,
        id: 'kibana/parent',
        inheritedFrom: { workloadId: 'parent-workflow' },
      };
      await expect(
        resolveRunRequest({ starterRequest, workflow: workflowWith(runAs) })
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      await expect(
        resolveRunRequest({ starterRequest, workflow: workflowWith(runAs), inheritedIdentity })
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
    }
  );
});
