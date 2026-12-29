/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SYSTEM_SECURITY_WORKER_FLOOR_ALERT_TRIAGE_ID,
  SYSTEM_SECURITY_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_ID,
  SYSTEM_SECURITY_WORKER_IDS,
} from '@kbn/alertzero-common';
import { loggerMock } from '@kbn/logging-mocks';
import { disableWorkersWhenOff } from './disable_workers_when_off';

type HuntState = 'enabled' | 'disabled' | 'missing' | 'unreadable';

const setup = ({
  spaces,
  installedCount = 1,
}: {
  /** `setting` is what the space's AlertZero setting reads as. */
  spaces: Record<string, { setting: 'on' | 'off' | 'unreadable'; hunt?: HuntState }>;
  installedCount?: number;
}) => {
  const hunt = new Map(Object.entries(spaces).map(([id, space]) => [id, space.hunt ?? 'missing']));
  const managedWorkflows = {
    listInstalledWorkflowStates: jest.fn().mockResolvedValue(
      Array.from({ length: installedCount }, () => ({
        workflowId: 'any',
        spaceId: 'any',
        definitionId: null,
        templateValues: null,
        documentVersion: 1,
      }))
    ),
    getWorkflowStatus: jest.fn(async (_id: string, { spaceId }: { spaceId: string }) => {
      const state = hunt.get(spaceId);
      if (state === 'unreadable') throw new Error('unavailable');
      return { installed: state !== 'missing', enabled: state === 'enabled' };
    }),
    disable: jest.fn(async (id: string, { spaceId }: { spaceId: string }) => {
      if (id === SYSTEM_SECURITY_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_ID) {
        const wasEnabled = hunt.get(spaceId) === 'enabled';
        if (wasEnabled) hunt.set(spaceId, 'disabled');
        return wasEnabled;
      }
      return true;
    }),
  };
  const disableThreatIntelSupply = jest.fn().mockResolvedValue(undefined);
  const enumerateSpaceIds = jest.fn().mockResolvedValue(Object.keys(spaces));
  const logger = loggerMock.create();
  const abortController = new AbortController();

  const run = () =>
    disableWorkersWhenOff({
      managedWorkflows: managedWorkflows as never,
      enumerateSpaceIds,
      isAlertZeroOff: async (spaceId) => {
        const { setting } = spaces[spaceId];
        if (setting === 'unreadable') throw new Error('unavailable');
        return setting === 'off';
      },
      disableThreatIntelSupply,
      logger,
      signal: abortController.signal,
    });

  const disabledIn = (spaceId: string) =>
    managedWorkflows.disable.mock.calls
      .filter(([, options]) => options.spaceId === spaceId)
      .map(([id]) => id);

  return {
    run,
    managedWorkflows,
    enumerateSpaceIds,
    disableThreatIntelSupply,
    disabledIn,
    logger,
    abortController,
  };
};

describe('disableWorkersWhenOff', () => {
  it('disables every Worker in a space with AlertZero off and none where it is on', async () => {
    const { run, managedWorkflows, disabledIn } = setup({
      spaces: { default: { setting: 'on' }, 'space-a': { setting: 'off' } },
    });

    await run();

    expect(disabledIn('default')).toEqual([]);
    expect(disabledIn('space-a')).toEqual([...SYSTEM_SECURITY_WORKER_IDS]);
    expect(managedWorkflows.disable).toHaveBeenCalledWith(
      SYSTEM_SECURITY_WORKER_FLOOR_ALERT_TRIAGE_ID,
      { spaceId: 'space-a', workflowIdSuffix: 'space-a' }
    );
  });

  it('leaves Workers alone when the setting cannot be read, and carries on', async () => {
    const { run, disabledIn, logger } = setup({
      spaces: { default: { setting: 'unreadable' }, 'space-a': { setting: 'off' } },
    });

    await run();

    expect(disabledIn('default')).toEqual([]);
    expect(disabledIn('space-a')).toEqual([...SYSTEM_SECURITY_WORKER_IDS]);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("space 'default'"));
  });

  it('carries on when one Worker cannot be disabled', async () => {
    const { run, managedWorkflows, disabledIn, logger } = setup({
      spaces: { default: { setting: 'off' } },
    });
    managedWorkflows.disable.mockRejectedValueOnce(new Error('conflict'));

    await run();

    expect(disabledIn('default')).toEqual([...SYSTEM_SECURITY_WORKER_IDS]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('reads no spaces when nothing is installed', async () => {
    const { run, enumerateSpaceIds } = setup({
      spaces: { default: { setting: 'off' } },
      installedCount: 0,
    });

    await run();

    expect(enumerateSpaceIds).not.toHaveBeenCalled();
  });

  it('does nothing, without a warning, when Workflows is not available', async () => {
    const { run, managedWorkflows, enumerateSpaceIds, logger } = setup({
      spaces: { default: { setting: 'off' } },
    });
    managedWorkflows.listInstalledWorkflowStates.mockRejectedValue(
      new Error('Workflows is not available in this environment')
    );

    await expect(run()).resolves.toBeUndefined();

    expect(enumerateSpaceIds).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('stops when the task is cancelled', async () => {
    const { run, managedWorkflows, abortController } = setup({
      spaces: { default: { setting: 'off' }, 'space-a': { setting: 'off' } },
    });
    managedWorkflows.disable.mockImplementationOnce(async () => {
      abortController.abort();
      return true;
    });

    await run();

    expect(managedWorkflows.disable).toHaveBeenCalledTimes(1);
  });

  describe('threat intel workflows', () => {
    it('turns off the shared ones once no space has Hunt enabled', async () => {
      const { run, disableThreatIntelSupply } = setup({
        spaces: {
          default: { setting: 'on', hunt: 'disabled' },
          'space-a': { setting: 'off', hunt: 'enabled' },
        },
      });

      await run();

      expect(disableThreatIntelSupply.mock.calls).toEqual([
        [{ spaceId: 'space-a', keepShared: false }],
      ]);
    });

    it('keeps the shared ones while another space has Hunt enabled', async () => {
      const { run, disableThreatIntelSupply } = setup({
        spaces: {
          default: { setting: 'on', hunt: 'enabled' },
          'space-a': { setting: 'off', hunt: 'enabled' },
        },
      });

      await run();

      expect(disableThreatIntelSupply.mock.calls).toEqual([
        [{ spaceId: 'space-a', keepShared: true }],
      ]);
    });

    it("keeps the shared ones when another space's Hunt cannot be read", async () => {
      const { run, disableThreatIntelSupply } = setup({
        spaces: {
          default: { setting: 'on', hunt: 'unreadable' },
          'space-a': { setting: 'off', hunt: 'disabled' },
        },
      });

      await run();

      expect(disableThreatIntelSupply).toHaveBeenCalledWith({
        spaceId: 'space-a',
        keepShared: true,
      });
    });

    it('leaves them alone in a space that never installed Hunt', async () => {
      const { run, disableThreatIntelSupply } = setup({
        spaces: { default: { setting: 'off', hunt: 'missing' } },
      });

      await run();

      expect(disableThreatIntelSupply).not.toHaveBeenCalled();
    });

    it('carries on to the next space when one fails', async () => {
      const { run, disableThreatIntelSupply, logger } = setup({
        spaces: {
          default: { setting: 'off', hunt: 'disabled' },
          'space-a': { setting: 'off', hunt: 'disabled' },
        },
      });
      disableThreatIntelSupply.mockRejectedValueOnce(new Error('conflict'));

      await run();

      expect(disableThreatIntelSupply).toHaveBeenCalledTimes(2);
      expect(logger.warn).toHaveBeenCalledTimes(1);
    });
  });
});
