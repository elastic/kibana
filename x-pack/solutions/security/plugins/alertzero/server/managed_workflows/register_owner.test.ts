/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ALERTZERO_ENABLED_SETTING_ID,
  SYSTEM_SECURITY_WORKER_IDS,
  SYSTEM_SECURITY_WORKER_FORENSICS_ENDPOINT_ANALYSIS_ID,
} from '@kbn/alertzero-common';
import { coreMock, savedObjectsClientMock, uiSettingsServiceMock } from '@kbn/core/server/mocks';
import { workflowsExtensionsMock } from '@kbn/workflows-extensions/server/mocks';
import { ALERTZERO_MANAGED_WORKFLOW_OWNER_ID } from '../../common/constants';
import { registerOwner } from './register_owner';

describe('AlertZero managed workflow execution gate', () => {
  const setup = () => {
    const core = coreMock.createStart();
    const workflowsExtensions = workflowsExtensionsMock.createSetup();
    const getCoreStart = jest.fn().mockResolvedValue(core);
    const internalClient = savedObjectsClientMock.create();
    core.savedObjects.getUnsafeInternalClient.mockReturnValue(internalClient);
    registerOwner({ workflowsExtensions, getCoreStart });
    const [[ownerId, options]] = workflowsExtensions.registerManagedWorkflowOwner.mock.calls;
    expect(ownerId).toBe(ALERTZERO_MANAGED_WORKFLOW_OWNER_ID);
    if (!options?.canStartExecution) throw new Error('Missing execution gate');

    return { core, canStartExecution: options.canStartExecution, getCoreStart, internalClient };
  };

  it.each(SYSTEM_SECURITY_WORKER_IDS)(
    'pauses %s when the space has no enabled AlertZero setting',
    async (definitionId) => {
      const { canStartExecution } = setup();

      await expect(canStartExecution({ definitionId, spaceId: 'default' })).resolves.toBe(false);
    }
  );

  it('uses the live setting in the execution space and allows the Worker again after re-enabling', async () => {
    const { core, canStartExecution, internalClient } = setup();
    const firstSpaceClient = savedObjectsClientMock.create();
    const secondSpaceClient = savedObjectsClientMock.create();
    const firstSpaceSettings = uiSettingsServiceMock.createClient();
    const secondSpaceSettings = uiSettingsServiceMock.createClient();
    internalClient.asScopedToNamespace.mockImplementation((spaceId) =>
      spaceId === 'first-space' ? firstSpaceClient : secondSpaceClient
    );
    core.uiSettings.asScopedToClient.mockImplementation((client) =>
      client === firstSpaceClient ? firstSpaceSettings : secondSpaceSettings
    );
    firstSpaceSettings.getUserProvided.mockResolvedValue({
      [ALERTZERO_ENABLED_SETTING_ID]: { userValue: false },
    });
    secondSpaceSettings.getUserProvided.mockResolvedValue({
      [ALERTZERO_ENABLED_SETTING_ID]: { userValue: true },
    });

    const definitionId = SYSTEM_SECURITY_WORKER_FORENSICS_ENDPOINT_ANALYSIS_ID;
    await expect(canStartExecution({ definitionId, spaceId: 'first-space' })).resolves.toBe(false);
    await expect(canStartExecution({ definitionId, spaceId: 'second-space' })).resolves.toBe(true);

    firstSpaceSettings.getUserProvided.mockResolvedValue({
      [ALERTZERO_ENABLED_SETTING_ID]: { userValue: true },
    });
    await expect(canStartExecution({ definitionId, spaceId: 'first-space' })).resolves.toBe(true);
    expect(firstSpaceSettings.getUserProvided).toHaveBeenNthCalledWith(1, true);
    expect(firstSpaceSettings.getUserProvided).toHaveBeenNthCalledWith(2, true);
  });

  it('pauses on a settings fallback and checks again on the next attempt', async () => {
    const { core, canStartExecution } = setup();
    const settings = uiSettingsServiceMock.createClient();
    core.uiSettings.asScopedToClient.mockReturnValue(settings);
    settings.getRegistered.mockReturnValue({ [ALERTZERO_ENABLED_SETTING_ID]: { value: false } });
    // Core returns only overrides for a forbidden or unavailable settings read.
    settings.getUserProvided.mockResolvedValueOnce({}).mockResolvedValueOnce({
      [ALERTZERO_ENABLED_SETTING_ID]: { userValue: true },
    });
    const start = {
      definitionId: SYSTEM_SECURITY_WORKER_FORENSICS_ENDPOINT_ANALYSIS_ID,
      spaceId: 'default',
    };
    await expect(canStartExecution(start)).resolves.toBe(false);
    await expect(canStartExecution(start)).resolves.toBe(true);
  });

  it('uses the registered default when the space has no setting value', async () => {
    const { core, canStartExecution } = setup();
    const settings = uiSettingsServiceMock.createClient();
    core.uiSettings.asScopedToClient.mockReturnValue(settings);
    settings.getRegistered.mockReturnValue({ [ALERTZERO_ENABLED_SETTING_ID]: { value: true } });

    await expect(
      canStartExecution({
        definitionId: SYSTEM_SECURITY_WORKER_FORENSICS_ENDPOINT_ANALYSIS_ID,
        spaceId: 'default',
      })
    ).resolves.toBe(true);
  });

  it('allows other managed definitions without reading the space setting', async () => {
    const { canStartExecution, getCoreStart } = setup();

    await expect(
      canStartExecution({
        definitionId: 'system-security-floor-alert-triage-batch',
        spaceId: 'default',
      })
    ).resolves.toBe(true);
    expect(getCoreStart).not.toHaveBeenCalled();
  });
});
