/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import {
  ALERTZERO_ACTION_WORKFLOW_IDS,
  ALERTZERO_ALERT_TRIAGE_WORKFLOW_IDS,
  ALERTZERO_ATTACK_DISCOVERY_WORKFLOW_IDS,
  ALERTZERO_FORENSICS_WORKFLOW_IDS,
  ALERTZERO_HUNT_CHILD_WORKFLOW_IDS,
  ALERTZERO_INVESTIGATION_SUMMARY_WORKFLOW_IDS,
  ALERTZERO_PROPOSAL_WORKFLOW_IDS,
  ALERTZERO_RULE_WORKFLOW_IDS,
} from '@kbn/workflows/managed';
import { GLOBAL_WORKFLOW_SPACE_ID } from '@kbn/workflows/server';
import type { WorkflowsExtensionsServerPluginStart } from '@kbn/workflows-extensions/server';
import {
  GLOBAL_WORKFLOW_INSTALL_CONCURRENCY,
  initializeManagedWorkflows,
} from './initialize_managed_workflows';

const RULE_TUNING_ID = 'system-security-detection-rule-tuning';
const GLOBAL_WORKFLOW_COUNT = [
  ALERTZERO_RULE_WORKFLOW_IDS,
  ALERTZERO_ACTION_WORKFLOW_IDS,
  ALERTZERO_ATTACK_DISCOVERY_WORKFLOW_IDS,
  ALERTZERO_FORENSICS_WORKFLOW_IDS,
  ALERTZERO_ALERT_TRIAGE_WORKFLOW_IDS,
  ALERTZERO_HUNT_CHILD_WORKFLOW_IDS,
  ALERTZERO_PROPOSAL_WORKFLOW_IDS,
  ALERTZERO_INVESTIGATION_SUMMARY_WORKFLOW_IDS,
].reduce((total, ids) => total + ids.length, 0);

const makeState = (spaceId: string) => ({
  workflowId: `wf-${spaceId}`,
  spaceId,
  definitionId: 'some-worker',
  templateValues: null,
  documentVersion: 1,
});

const createDependencies = () => {
  const client = {
    install: jest.fn(async (_id: string, _options: Record<string, unknown>) => undefined),
    uninstall: jest.fn(async (_id: string, _options: Record<string, unknown>) => undefined),
    ready: jest.fn(async () => undefined),
    execute: jest.fn(),
    getWorkflowStatus: jest.fn(async (id: string) => ({
      definitionId: id,
      status: 'intact',
    })) as jest.Mock,
    getInstalledWorkflowState: jest.fn(async (id: string, spaceId: string) => ({
      workflowId: id,
      spaceId,
      definitionId: id,
      templateValues: null,
      documentVersion: 1,
    })) as jest.Mock,
    listInstalledWorkflowStates: jest.fn().mockResolvedValue([]),
  };
  const workflowsExtensions = {
    initManagedWorkflowsClient: jest.fn(async () => client),
  } as unknown as WorkflowsExtensionsServerPluginStart;
  const logger = loggerMock.create();
  return { client, workflowsExtensions, logger };
};

describe('initializeManagedWorkflows', () => {
  it('installs only global workflows before reconciliation', async () => {
    const { client, workflowsExtensions, logger } = createDependencies();

    await initializeManagedWorkflows({ workflowsExtensions, logger });

    expect(client.install.mock.calls.map(([id]) => id)).toEqual([
      ...ALERTZERO_RULE_WORKFLOW_IDS,
      ...ALERTZERO_ACTION_WORKFLOW_IDS,
      ...ALERTZERO_ATTACK_DISCOVERY_WORKFLOW_IDS,
      ...ALERTZERO_FORENSICS_WORKFLOW_IDS,
      ...ALERTZERO_ALERT_TRIAGE_WORKFLOW_IDS,
      ...ALERTZERO_HUNT_CHILD_WORKFLOW_IDS,
      ...ALERTZERO_PROPOSAL_WORKFLOW_IDS,
      ...ALERTZERO_INVESTIGATION_SUMMARY_WORKFLOW_IDS,
    ]);
    expect(client.install).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ workflowIdSuffix: expect.any(String) })
    );
    expect(client.ready).toHaveBeenCalledTimes(1);
  });

  it('limits how many global workflows install at the same time', async () => {
    const { client, workflowsExtensions, logger } = createDependencies();
    let inFlight = 0;
    let maxInFlight = 0;
    client.install.mockImplementation(async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setImmediate(resolve));
      inFlight -= 1;
    });

    await initializeManagedWorkflows({ workflowsExtensions, logger });

    expect(client.install).toHaveBeenCalledTimes(GLOBAL_WORKFLOW_COUNT);
    expect(maxInFlight).toBe(GLOBAL_WORKFLOW_INSTALL_CONCURRENCY);
  });

  it('checks each hunt child in the global space before reconciling', async () => {
    const { client, workflowsExtensions, logger } = createDependencies();

    await initializeManagedWorkflows({ workflowsExtensions, logger });

    expect(client.getWorkflowStatus.mock.calls).toEqual(
      ALERTZERO_HUNT_CHILD_WORKFLOW_IDS.map((id) => [id, { spaceId: GLOBAL_WORKFLOW_SPACE_ID }])
    );
    expect(client.ready).toHaveBeenCalledTimes(1);
  });

  it.each(['missing', 'disabled', 'invalid', 'drifted'])(
    'does not reconcile when a hunt child is %s after install',
    async (status) => {
      const { client, workflowsExtensions, logger } = createDependencies();
      client.getWorkflowStatus.mockImplementation(async (id: string) => ({
        definitionId: id,
        status: id === 'system-security-hunt-technology-gate' ? status : 'intact',
      }));

      await expect(initializeManagedWorkflows({ workflowsExtensions, logger })).resolves.toBe(
        client
      );

      expect(logger.error).toHaveBeenCalledWith(
        `Managed AlertZero hunt workflow "system-security-hunt-technology-gate" is ${status}`
      );
      expect(client.ready).not.toHaveBeenCalled();
    }
  );

  it('still reconciles when the hunt child check cannot read the status', async () => {
    const { client, workflowsExtensions, logger } = createDependencies();
    client.getWorkflowStatus.mockRejectedValue(
      new Error('Workflows is not available in this environment')
    );

    await expect(initializeManagedWorkflows({ workflowsExtensions, logger })).resolves.toBe(client);

    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('not available'));
    expect(client.ready).toHaveBeenCalledTimes(1);
  });

  it('keeps installing the remaining workflows when one install fails', async () => {
    const { client, workflowsExtensions, logger } = createDependencies();
    client.install.mockRejectedValueOnce(new Error('first install failed'));

    await initializeManagedWorkflows({ workflowsExtensions, logger });

    expect(client.install).toHaveBeenCalledTimes(GLOBAL_WORKFLOW_COUNT);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining(`"${ALERTZERO_RULE_WORKFLOW_IDS[0]}"`)
    );
  });

  it('does not reconcile when a required rule workflow install fails', async () => {
    const { client, workflowsExtensions, logger } = createDependencies();
    client.install.mockRejectedValueOnce(new Error('rule workflow install failed'));

    await initializeManagedWorkflows({ workflowsExtensions, logger });

    expect(client.ready).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('rule workflow install failed')
    );
  });

  it('returns the managed client when ready reconciliation fails', async () => {
    const { client, workflowsExtensions, logger } = createDependencies();
    client.ready.mockRejectedValueOnce(new Error('reconciliation failed'));

    await expect(initializeManagedWorkflows({ workflowsExtensions, logger })).resolves.toBe(client);

    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('reconciliation failed'));
  });

  describe('ensureAgentForSpace', () => {
    it('calls ensureAgentForSpace once per unique space from installed worker states', async () => {
      const { client, workflowsExtensions, logger } = createDependencies();
      const ensureAgentForSpace = jest.fn(async () => undefined);
      client.listInstalledWorkflowStates.mockResolvedValue([
        makeState('space-a'),
        makeState('space-b'),
        makeState('space-a'), // duplicate — should only call once
      ]);

      await initializeManagedWorkflows({ workflowsExtensions, logger, ensureAgentForSpace });

      expect(ensureAgentForSpace).toHaveBeenCalledTimes(2);
      expect(ensureAgentForSpace).toHaveBeenCalledWith('space-a');
      expect(ensureAgentForSpace).toHaveBeenCalledWith('space-b');
    });

    it('excludes the global workflow space', async () => {
      const { client, workflowsExtensions, logger } = createDependencies();
      const ensureAgentForSpace = jest.fn(async () => undefined);
      client.listInstalledWorkflowStates.mockResolvedValue([
        makeState(GLOBAL_WORKFLOW_SPACE_ID),
        makeState('space-a'),
      ]);

      await initializeManagedWorkflows({ workflowsExtensions, logger, ensureAgentForSpace });

      expect(ensureAgentForSpace).toHaveBeenCalledTimes(1);
      expect(ensureAgentForSpace).toHaveBeenCalledWith('space-a');
      expect(ensureAgentForSpace).not.toHaveBeenCalledWith(GLOBAL_WORKFLOW_SPACE_ID);
    });

    it('does not call ensureAgentForSpace when not provided', async () => {
      const { client, workflowsExtensions, logger } = createDependencies();
      client.listInstalledWorkflowStates.mockResolvedValue([makeState('space-a')]);

      await initializeManagedWorkflows({ workflowsExtensions, logger });

      expect(client.listInstalledWorkflowStates).not.toHaveBeenCalled();
    });

    it('logs a warning when ensureAgentForSpace fails for a space', async () => {
      const { client, workflowsExtensions, logger } = createDependencies();
      const ensureAgentForSpace = jest.fn().mockRejectedValueOnce(new Error('agent ensure failed'));
      client.listInstalledWorkflowStates.mockResolvedValue([makeState('space-a')]);

      await initializeManagedWorkflows({ workflowsExtensions, logger, ensureAgentForSpace });

      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('"space-a"') && expect.stringContaining('agent ensure failed')
      );
    });

    it('never rewrites an installed Worker document, even one behind the current defaults', async () => {
      const { client, workflowsExtensions, logger } = createDependencies();
      client.listInstalledWorkflowStates.mockResolvedValue([
        {
          workflowId: `${RULE_TUNING_ID}-default`,
          spaceId: 'default',
          definitionId: RULE_TUNING_ID,
          templateValues: { settingsVersion: 1, autonomyLevel: 'supervised' },
          documentVersion: 9,
        },
      ]);

      await initializeManagedWorkflows({
        workflowsExtensions,
        logger,
        ensureAgentForSpace: jest.fn(),
      });

      expect(client.install).not.toHaveBeenCalledWith(RULE_TUNING_ID, expect.anything());
    });

    it('logs a warning when listInstalledWorkflowStates throws', async () => {
      const { client, workflowsExtensions, logger } = createDependencies();
      const ensureAgentForSpace = jest.fn(async () => undefined);
      client.listInstalledWorkflowStates.mockRejectedValue(new Error('storage unavailable'));

      await initializeManagedWorkflows({ workflowsExtensions, logger, ensureAgentForSpace });

      expect(ensureAgentForSpace).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('storage unavailable'));
    });
  });
});
