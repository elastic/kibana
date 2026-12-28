/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock, httpServerMock } from '@kbn/core/server/mocks';
import { resolveWorkflowAccess } from './has_workflow_access';

const privateWorkflow = {
  owner_id: 'u_alice',
  access_control: { access_mode: 'private' as const, entries: [] },
};

describe('resolveWorkflowAccess', () => {
  const request = httpServerMock.createKibanaRequest();
  const options = { id: 'workflow-1', spaceId: 'default' };

  it('returns the profile that passed the check of a private workflow', async () => {
    const core = coreMock.createStart();
    core.userProfile.getCurrentProfileId.mockResolvedValue('u_alice');

    await expect(resolveWorkflowAccess(privateWorkflow, request, core, options)).resolves.toEqual({
      allowed: true,
      profileId: 'u_alice',
    });
  });

  it('returns the resolved profile when the check denies it', async () => {
    const core = coreMock.createStart();
    core.userProfile.getCurrentProfileId.mockResolvedValue('u_bob');

    await expect(resolveWorkflowAccess(privateWorkflow, request, core, options)).resolves.toEqual({
      allowed: false,
      profileId: 'u_bob',
    });
  });

  it('denies a private workflow when no profile resolves', async () => {
    const core = coreMock.createStart();
    core.userProfile.getCurrentProfileId.mockResolvedValue(null);

    await expect(resolveWorkflowAccess(privateWorkflow, request, core, options)).resolves.toEqual({
      allowed: false,
    });
  });

  it('allows a workflow without access control without resolving a profile', async () => {
    const core = coreMock.createStart();

    await expect(resolveWorkflowAccess({}, request, core, options)).resolves.toEqual({
      allowed: true,
    });
    expect(core.userProfile.getCurrentProfileId).not.toHaveBeenCalled();
  });
});
