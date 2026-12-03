/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SECURITY_ALERT_ANALYSIS_WORKFLOW_ID,
  ENDPOINT_KNOWLEDGE_SEARCH_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import { GLOBAL_WORKFLOW_SPACE_ID } from '@kbn/workflows/server';
import { workflowsExtensionsMock } from '@kbn/workflows-extensions/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { coreMock } from '@kbn/core/server/mocks';
import {
  installSecurityManagedWorkflowsAndMarkReady,
  installThreatIntelManagedWorkflowsForSpaces,
} from './security_managed_workflows';
import * as threatIntelInstall from './threat_intel_workflow/install';
import * as alertAnalysisInstall from './alert_analysis_workflow/install';
import * as enumerate from './lib/enumerate_space_ids';

jest.mock('./threat_intel_workflow/install');
jest.mock('./alert_analysis_workflow/install');
jest.mock('./lib/enumerate_space_ids');

describe('installSecurityManagedWorkflowsAndMarkReady', () => {
  const createManagedClient = () => ({
    install: jest.fn().mockResolvedValue(undefined),
    installMany: jest.fn().mockResolvedValue({ failed: [] }),
    uninstall: jest.fn().mockResolvedValue(undefined),
    disable: jest.fn().mockResolvedValue(true),
    ready: jest.fn().mockResolvedValue(undefined),
    execute: jest.fn().mockResolvedValue('mock-execution-id'),
    getInstalledWorkflowState: jest.fn().mockResolvedValue(null),
    listInstalledWorkflowStates: jest.fn().mockResolvedValue([]),
    getWorkflowStatus: jest.fn().mockResolvedValue({
      status: 'intact',
      workflowId: SECURITY_ALERT_ANALYSIS_WORKFLOW_ID,
      definitionId: SECURITY_ALERT_ANALYSIS_WORKFLOW_ID,
      spaceId: 'default',
      installed: true,
      enabled: true,
      valid: true,
      managedBy: 'securitySolution',
      storedVersion: 1,
      registryVersion: 1,
      storedHash: 'mock-hash',
      registryHash: 'mock-hash',
    }),
  });

  beforeEach(() => {
    jest.clearAllMocks();
    (enumerate.enumerateSpaceIds as jest.Mock).mockResolvedValue(['default']);
    (alertAnalysisInstall.installSecurityAlertAnalysisWorkflow as jest.Mock).mockResolvedValue(
      undefined
    );
    (threatIntelInstall.installThreatIntelManagedWorkflows as jest.Mock).mockResolvedValue(
      undefined
    );
    (threatIntelInstall.uninstallThreatIntelManagedWorkflows as jest.Mock).mockResolvedValue(
      undefined
    );
  });

  it.each([true, false])(
    'synchronizes endpoint workflows before ready with enabled %s',
    async (enabled) => {
      const managed = createManagedClient();
      const order: string[] = [];
      const action = enabled ? 'install' : 'uninstall';
      managed[action].mockImplementation(async (workflowId) => {
        if (workflowId === ENDPOINT_KNOWLEDGE_SEARCH_WORKFLOW_ID) {
          order.push('knowledge');
        }
      });
      managed.ready.mockImplementation(async () => {
        order.push('ready');
      });
      const workflowsExtensions = workflowsExtensionsMock.createStart();
      workflowsExtensions.initManagedWorkflowsClient.mockResolvedValue(managed);

      await installSecurityManagedWorkflowsAndMarkReady({
        workflowsExtensions,
        logger: loggerMock.create(),
        threatIntelSupplyEnabled: false,
        experimentalFeatures: { automaticTroubleshootingUniversalSkill: enabled },
        bootstrapReady: Promise.resolve(),
        core: coreMock.createStart(),
      });

      expect(managed[action]).toHaveBeenCalledWith(ENDPOINT_KNOWLEDGE_SEARCH_WORKFLOW_ID, {
        spaceId: GLOBAL_WORKFLOW_SPACE_ID,
      });
      expect(order).toEqual(['knowledge', 'ready']);
      expect(managed.ready).toHaveBeenCalledTimes(1);
    }
  );

  it('calls ready exactly once after alert analysis and threat intel install when the flag is on', async () => {
    const managed = createManagedClient();
    const order: string[] = [];
    managed.ready.mockImplementation(async () => {
      order.push('ready');
    });
    (alertAnalysisInstall.installSecurityAlertAnalysisWorkflow as jest.Mock).mockImplementation(
      async () => {
        order.push('alert');
      }
    );
    (threatIntelInstall.installThreatIntelManagedWorkflows as jest.Mock).mockImplementation(
      async () => {
        order.push('ti');
      }
    );

    const workflowsExtensions = workflowsExtensionsMock.createStart();
    workflowsExtensions.initManagedWorkflowsClient.mockResolvedValue(managed);

    await installSecurityManagedWorkflowsAndMarkReady({
      workflowsExtensions,
      logger: loggerMock.create(),
      threatIntelSupplyEnabled: true,
      experimentalFeatures: { automaticTroubleshootingUniversalSkill: false },
      bootstrapReady: Promise.resolve(),
      core: coreMock.createStart(),
    });

    expect(order).toEqual(['alert', 'ti', 'ready']);
    expect(managed.ready).toHaveBeenCalledTimes(1);
    expect(threatIntelInstall.installThreatIntelManagedWorkflows).toHaveBeenCalled();
    expect(threatIntelInstall.uninstallThreatIntelManagedWorkflows).not.toHaveBeenCalled();
  });

  it('uninstalls threat intel workflows and still calls ready once when the flag is off', async () => {
    const managed = createManagedClient();
    const workflowsExtensions = workflowsExtensionsMock.createStart();
    workflowsExtensions.initManagedWorkflowsClient.mockResolvedValue(managed);

    await installSecurityManagedWorkflowsAndMarkReady({
      workflowsExtensions,
      logger: loggerMock.create(),
      threatIntelSupplyEnabled: false,
      experimentalFeatures: { automaticTroubleshootingUniversalSkill: false },
      bootstrapReady: Promise.resolve(),
      core: coreMock.createStart(),
    });

    expect(alertAnalysisInstall.installSecurityAlertAnalysisWorkflow).toHaveBeenCalledWith({
      managedWorkflowsClient: managed,
    });
    expect(threatIntelInstall.uninstallThreatIntelManagedWorkflows).toHaveBeenCalled();
    expect(threatIntelInstall.installThreatIntelManagedWorkflows).not.toHaveBeenCalled();
    expect(managed.ready).toHaveBeenCalledTimes(1);
  });

  // ready() would delete the live TI workflows from earlier boots as orphans.
  it('skips ready when threat intel install fails', async () => {
    const managed = createManagedClient();
    (threatIntelInstall.installThreatIntelManagedWorkflows as jest.Mock).mockRejectedValue(
      new Error('boom')
    );
    const workflowsExtensions = workflowsExtensionsMock.createStart();
    workflowsExtensions.initManagedWorkflowsClient.mockResolvedValue(managed);

    await installSecurityManagedWorkflowsAndMarkReady({
      workflowsExtensions,
      logger: loggerMock.create(),
      threatIntelSupplyEnabled: true,
      experimentalFeatures: { automaticTroubleshootingUniversalSkill: false },
      bootstrapReady: Promise.resolve(),
      core: coreMock.createStart(),
    });

    expect(managed.ready).not.toHaveBeenCalled();
  });

  it('skips ready when threat intel bootstrap fails, before any install', async () => {
    const managed = createManagedClient();
    const workflowsExtensions = workflowsExtensionsMock.createStart();
    workflowsExtensions.initManagedWorkflowsClient.mockResolvedValue(managed);
    const bootstrapReady = Promise.reject(new Error('no_shard_available_action_exception'));
    const logger = loggerMock.create();

    await installSecurityManagedWorkflowsAndMarkReady({
      workflowsExtensions,
      logger,
      threatIntelSupplyEnabled: true,
      experimentalFeatures: { automaticTroubleshootingUniversalSkill: false },
      bootstrapReady,
      core: coreMock.createStart(),
    });

    expect(threatIntelInstall.installThreatIntelManagedWorkflows).not.toHaveBeenCalled();
    expect(managed.ready).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Skipping securitySolution managed workflows ready()')
    );
  });

  it('skips ready when alert analysis install fails', async () => {
    const managed = createManagedClient();
    (alertAnalysisInstall.installSecurityAlertAnalysisWorkflow as jest.Mock).mockRejectedValue(
      new Error('boom')
    );
    const workflowsExtensions = workflowsExtensionsMock.createStart();
    workflowsExtensions.initManagedWorkflowsClient.mockResolvedValue(managed);

    await installSecurityManagedWorkflowsAndMarkReady({
      workflowsExtensions,
      logger: loggerMock.create(),
      threatIntelSupplyEnabled: false,
      experimentalFeatures: { automaticTroubleshootingUniversalSkill: false },
      bootstrapReady: Promise.resolve(),
      core: coreMock.createStart(),
    });

    expect(managed.ready).not.toHaveBeenCalled();
  });

  it('skips ready when an endpoint workflow install fails', async () => {
    const managed = createManagedClient();
    managed.install.mockImplementation(async (workflowId) => {
      if (workflowId === ENDPOINT_KNOWLEDGE_SEARCH_WORKFLOW_ID) {
        throw new Error('boom');
      }
    });
    const workflowsExtensions = workflowsExtensionsMock.createStart();
    workflowsExtensions.initManagedWorkflowsClient.mockResolvedValue(managed);

    await installSecurityManagedWorkflowsAndMarkReady({
      workflowsExtensions,
      logger: loggerMock.create(),
      threatIntelSupplyEnabled: false,
      experimentalFeatures: { automaticTroubleshootingUniversalSkill: true },
      bootstrapReady: Promise.resolve(),
      core: coreMock.createStart(),
    });

    expect(managed.ready).not.toHaveBeenCalled();
  });

  it('awaits bootstrap before installing threat intel workflows', async () => {
    let resolveBootstrap!: () => void;
    const bootstrapReady = new Promise<void>((resolve) => {
      resolveBootstrap = resolve;
    });
    const managed = createManagedClient();
    const workflowsExtensions = workflowsExtensionsMock.createStart();
    workflowsExtensions.initManagedWorkflowsClient.mockResolvedValue(managed);

    const pending = installSecurityManagedWorkflowsAndMarkReady({
      workflowsExtensions,
      logger: loggerMock.create(),
      threatIntelSupplyEnabled: true,
      experimentalFeatures: { automaticTroubleshootingUniversalSkill: false },
      bootstrapReady,
      core: coreMock.createStart(),
    });

    await new Promise(process.nextTick);
    expect(threatIntelInstall.installThreatIntelManagedWorkflows).not.toHaveBeenCalled();
    resolveBootstrap();
    await pending;
    expect(threatIntelInstall.installThreatIntelManagedWorkflows).toHaveBeenCalled();
  });

  it('installThreatIntelManagedWorkflowsForSpaces installs TI for enumerated spaces', async () => {
    const managed = createManagedClient();
    const workflowsExtensions = workflowsExtensionsMock.createStart();
    workflowsExtensions.initManagedWorkflowsClient.mockResolvedValue(managed);
    (enumerate.enumerateSpaceIds as jest.Mock).mockResolvedValue(['default', 'another']);

    await installThreatIntelManagedWorkflowsForSpaces({
      workflowsExtensions,
      logger: loggerMock.create(),
      core: coreMock.createStart(),
    });

    expect(threatIntelInstall.installThreatIntelManagedWorkflows).toHaveBeenCalledWith({
      managedWorkflowsClient: managed,
      spaceIds: ['default', 'another'],
      logger: expect.anything(),
    });
  });

  it('installThreatIntelManagedWorkflowsForSpaces rethrows after logging so recovery can retry', async () => {
    const workflowsExtensions = workflowsExtensionsMock.createStart();
    workflowsExtensions.initManagedWorkflowsClient.mockRejectedValue(new Error('no client'));
    const logger = loggerMock.create();

    await expect(
      installThreatIntelManagedWorkflowsForSpaces({
        workflowsExtensions,
        logger,
        core: coreMock.createStart(),
      })
    ).rejects.toThrow('no client');
    expect(logger.warn).toHaveBeenCalled();
  });

  it('installs alert analysis in the global space via the shared client', async () => {
    const managed = createManagedClient();
    const workflowsExtensions = workflowsExtensionsMock.createStart();
    workflowsExtensions.initManagedWorkflowsClient.mockResolvedValue(managed);
    (alertAnalysisInstall.installSecurityAlertAnalysisWorkflow as jest.Mock).mockImplementation(
      async ({ managedWorkflowsClient }) => {
        await managedWorkflowsClient.install(SECURITY_ALERT_ANALYSIS_WORKFLOW_ID, {
          spaceId: GLOBAL_WORKFLOW_SPACE_ID,
        });
      }
    );

    await installSecurityManagedWorkflowsAndMarkReady({
      workflowsExtensions,
      logger: loggerMock.create(),
      threatIntelSupplyEnabled: false,
      experimentalFeatures: { automaticTroubleshootingUniversalSkill: false },
      bootstrapReady: Promise.resolve(),
      core: coreMock.createStart(),
    });

    expect(alertAnalysisInstall.installSecurityAlertAnalysisWorkflow).toHaveBeenCalled();
  });
});
