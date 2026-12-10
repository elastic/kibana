/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart } from '@kbn/core-lifecycle-server';
import { coreMock, savedObjectsRepositoryMock } from '@kbn/core/server/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { licenseMock } from '@kbn/licensing-plugin/common/licensing.mock';
import type { ConcreteTaskInstance } from '@kbn/task-manager-plugin/server';
import {
  RebalancePrivateLocationShardsTask,
  REBALANCE_SHARDS_TASK_ID,
  DEFAULT_REBALANCE_SCHEDULE,
  MAX_PIN_CLEAR_ATTEMPTS,
  PIN_NUDGE_MAX_WAIT_MS,
  PIN_NUDGE_POLL_MS,
  runRebalanceShardsTaskSoon,
} from './rebalance_private_location_shards_task';
import {
  REBALANCE_SHARDS_ENABLED_STATE_KEY,
  REBALANCE_SHARDS_PIN_CLEAR_ATTEMPTS_STATE_KEY,
  REBALANCE_SHARDS_PINS_CLEARED_STATE_KEY,
} from './rebalance_shards_enabled';
import type { SyntheticsServerSetup } from '../types';
import {
  EMPTY_REBALANCE_RESULT,
  type RebalanceShardsResult,
} from '../synthetics_service/private_location/rebalance_stats';
import {
  PL_REBALANCE_EVENT_TYPE,
  PL_SHARDING_SNAPSHOT_EVENT_TYPE,
  PL_SHARDING_STATE_EVENT_TYPE,
} from '../telemetry/constants';
import type { SyntheticsMonitorClient } from '../synthetics_service/synthetics_monitor/synthetics_monitor_client';
import * as getPrivateLocationsModule from '../synthetics_service/get_private_locations';
import * as getAgentInfoModule from '../synthetics_service/private_location/get_agent_info';
import type { AgentInfo } from '../synthetics_service/private_location/get_agent_info';
import * as getActiveAgentIdsModule from '../synthetics_service/private_location/get_active_agent_ids';
import {
  RECOVERY_STABILITY_MS,
  STALE_CHECKIN_MS,
  STALE_DATA_MS,
  healthySinceKey,
} from '../synthetics_service/private_location/plan_rebalance';

const NOW = 1_700_000_000_000;

const mockTaskManagerStart = taskManagerMock.createStart();
const mockSoRepo = savedObjectsRepositoryMock.create();
const mockLogger = loggerMock.create();
const rebalanceResult = (over: Partial<RebalanceShardsResult> = {}): RebalanceShardsResult => ({
  ...EMPTY_REBALANCE_RESULT,
  ...over,
});
const mockRebalanceShards = jest.fn().mockResolvedValue(rebalanceResult());
const mockReportEvent = jest.fn();
const mockClearShardConditions = jest.fn().mockResolvedValue({ cleared: 0, failed: 0 });
const mockBumpAgentPolicyRevision = jest.fn().mockResolvedValue(undefined);
const mockGetAgentPolicyRevision = jest.fn().mockResolvedValue(1);

const mockSyntheticsMonitorClient = {
  privateLocationAPI: {
    rebalanceShards: mockRebalanceShards,
    clearShardConditions: mockClearShardConditions,
    bumpAgentPolicyRevision: mockBumpAgentPolicyRevision,
    getAgentPolicyRevision: mockGetAgentPolicyRevision,
  },
} as unknown as SyntheticsMonitorClient;

const coreStart = coreMock.createStart() as CoreStart;
(coreStart.savedObjects.createInternalRepository as jest.Mock).mockReturnValue(mockSoRepo);

const enterpriseLicense = () => licenseMock.createLicense({ license: { type: 'enterprise' } });
const mockGetLicense = jest.fn();

const mockServerSetup = {
  coreStart,
  logger: mockLogger,
  config: { enabled: true },
  stackVersion: '9.6.0',
  telemetry: { reportEvent: mockReportEvent },
  pluginsStart: { taskManager: mockTaskManagerStart, licensing: { getLicense: mockGetLicense } },
} as unknown as SyntheticsServerSetup;

const location = (over: Partial<Record<string, unknown>> = {}) =>
  ({
    id: 'loc-1',
    label: 'Location 1',
    agentPolicyId: 'ap-1',
    ...over,
  }) as unknown as Awaited<
    ReturnType<typeof getPrivateLocationsModule.getPrivateLocations>
  >[number];

const agentInfo = (
  lastCheckin: number,
  memoryMib: number | null = null,
  complete = false,
  policyRevision: number | null = 1
): AgentInfo => ({
  lastCheckin,
  memoryMib,
  complete,
  policyRevision,
});

const taskInstance = (
  state: Record<string, unknown> = {},
  over: Partial<ConcreteTaskInstance> = {}
): ConcreteTaskInstance =>
  ({ id: REBALANCE_SHARDS_TASK_ID, state, params: {}, ...over }) as unknown as ConcreteTaskInstance;

const makeTask = () =>
  new RebalancePrivateLocationShardsTask(mockServerSetup, mockSyntheticsMonitorClient);

const openSignal = () => new AbortController().signal;

const run = (
  state: Record<string, unknown> = {},
  signal: AbortSignal = openSignal(),
  taskOver: Partial<ConcreteTaskInstance> = {}
) => makeTask().runTask({ taskInstance: taskInstance(state, taskOver), signal });

describe('RebalancePrivateLocationShardsTask', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(NOW);
    mockTaskManagerStart.get.mockReset();
    mockGetLicense.mockResolvedValue(enterpriseLicense());
    mockRebalanceShards.mockResolvedValue(rebalanceResult());
    mockClearShardConditions.mockResolvedValue({ cleared: 0, failed: 0 });
    mockBumpAgentPolicyRevision.mockResolvedValue(undefined);
    mockGetAgentPolicyRevision.mockResolvedValue(1);
  });

  afterEach(() => jest.useRealTimers());

  describe('start', () => {
    it('schedules with the default interval when the task does not exist yet', async () => {
      mockTaskManagerStart.get.mockRejectedValueOnce(new Error('not found'));

      await makeTask().start();

      expect(mockTaskManagerStart.ensureScheduled).toHaveBeenCalledWith(
        expect.objectContaining({
          id: REBALANCE_SHARDS_TASK_ID,
          schedule: { interval: DEFAULT_REBALANCE_SCHEDULE },
        })
      );
      expect(mockTaskManagerStart.removeIfExists).not.toHaveBeenCalled();
      expect(mockTaskManagerStart.bulkEnable).toHaveBeenCalledWith(
        [REBALANCE_SHARDS_TASK_ID],
        false
      );
    });

    it('preserves a user-configured interval already on the task', async () => {
      mockTaskManagerStart.get.mockResolvedValueOnce({ schedule: { interval: '5m' } } as never);

      await makeTask().start();

      expect(mockTaskManagerStart.ensureScheduled).toHaveBeenCalledWith(
        expect.objectContaining({ schedule: { interval: '5m' } })
      );
    });
  });

  describe('runTask', () => {
    it('clears leftover agent pins and skips rebalance when the kill-switch is off', async () => {
      const getPrivateLocationsSpy = jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations');
      const getAgentInfo = jest.spyOn(getAgentInfoModule, 'getAgentInfo');
      mockClearShardConditions.mockResolvedValue({ cleared: 3, failed: 0 });

      const result = await run({ keep: 1, [REBALANCE_SHARDS_ENABLED_STATE_KEY]: false });

      expect(mockClearShardConditions).toHaveBeenCalledTimes(1);
      expect(getPrivateLocationsSpy).not.toHaveBeenCalled();
      expect(getAgentInfo).not.toHaveBeenCalled();
      expect(mockRebalanceShards).not.toHaveBeenCalled();
      expect(result.state).toEqual({
        shardingMode: 'switch_off',
        keep: 1,
        [REBALANCE_SHARDS_ENABLED_STATE_KEY]: false,
        [REBALANCE_SHARDS_PINS_CLEARED_STATE_KEY]: true,
        [REBALANCE_SHARDS_PIN_CLEAR_ATTEMPTS_STATE_KEY]: 0,
      });
      expect(mockLogger.debug).toHaveBeenCalledWith(
        expect.stringContaining('disabled; cleared 3 agent pin(s)')
      );
    });

    it('skips the Fleet drain on later disabled cycles once pins are cleared', async () => {
      const result = await run({
        keep: 1,
        [REBALANCE_SHARDS_ENABLED_STATE_KEY]: false,
        [REBALANCE_SHARDS_PINS_CLEARED_STATE_KEY]: true,
      });

      expect(mockClearShardConditions).not.toHaveBeenCalled();
      expect(mockRebalanceShards).not.toHaveBeenCalled();
      expect(result.state).toEqual({
        shardingMode: 'switch_off',
        keep: 1,
        [REBALANCE_SHARDS_ENABLED_STATE_KEY]: false,
        [REBALANCE_SHARDS_PINS_CLEARED_STATE_KEY]: true,
      });
    });

    it('does not latch pinsCleared when some Fleet writes fail, so the next cycle retries', async () => {
      mockClearShardConditions.mockResolvedValue({ cleared: 2, failed: 1 });

      const result = await run({ [REBALANCE_SHARDS_ENABLED_STATE_KEY]: false });

      expect(mockClearShardConditions).toHaveBeenCalledTimes(1);
      expect(result.state).toEqual({
        shardingMode: 'switch_off',
        [REBALANCE_SHARDS_ENABLED_STATE_KEY]: false,
        [REBALANCE_SHARDS_PIN_CLEAR_ATTEMPTS_STATE_KEY]: 1,
      });
    });

    it('stops retrying the Fleet drain after MAX_PIN_CLEAR_ATTEMPTS failures', async () => {
      mockClearShardConditions.mockResolvedValue({ cleared: 0, failed: 1 });

      const lastRetry = await run({
        [REBALANCE_SHARDS_ENABLED_STATE_KEY]: false,
        [REBALANCE_SHARDS_PIN_CLEAR_ATTEMPTS_STATE_KEY]: MAX_PIN_CLEAR_ATTEMPTS - 1,
      });

      expect(mockClearShardConditions).toHaveBeenCalledTimes(1);
      expect(lastRetry.state).toEqual({
        shardingMode: 'switch_off',
        [REBALANCE_SHARDS_ENABLED_STATE_KEY]: false,
        [REBALANCE_SHARDS_PIN_CLEAR_ATTEMPTS_STATE_KEY]: MAX_PIN_CLEAR_ATTEMPTS,
      });
      expect(mockLogger.warn).toHaveBeenCalledWith(expect.stringContaining('giving up'));

      mockClearShardConditions.mockClear();
      const exhausted = await run({
        [REBALANCE_SHARDS_ENABLED_STATE_KEY]: false,
        [REBALANCE_SHARDS_PIN_CLEAR_ATTEMPTS_STATE_KEY]: MAX_PIN_CLEAR_ATTEMPTS,
      });

      expect(mockClearShardConditions).not.toHaveBeenCalled();
      expect(exhausted.state).toEqual({
        shardingMode: 'switch_off',
        [REBALANCE_SHARDS_ENABLED_STATE_KEY]: false,
        [REBALANCE_SHARDS_PIN_CLEAR_ATTEMPTS_STATE_KEY]: MAX_PIN_CLEAR_ATTEMPTS,
      });
    });

    it('counts a thrown drain as a failed attempt', async () => {
      mockClearShardConditions.mockRejectedValue(new Error('fleet boom'));

      const result = await run({ [REBALANCE_SHARDS_ENABLED_STATE_KEY]: false });

      expect(result.state).toEqual({
        shardingMode: 'switch_off',
        [REBALANCE_SHARDS_ENABLED_STATE_KEY]: false,
        [REBALANCE_SHARDS_PIN_CLEAR_ATTEMPTS_STATE_KEY]: 1,
      });
      expect(mockLogger.warn).toHaveBeenCalledWith(expect.stringContaining('fleet boom'));
    });

    it('does not latch pinsCleared when a mid-run PUT turns the switch back on', async () => {
      mockClearShardConditions.mockResolvedValue({ cleared: 1, failed: 0 });
      mockTaskManagerStart.get.mockResolvedValue({
        state: { [REBALANCE_SHARDS_ENABLED_STATE_KEY]: true },
      } as never);

      const result = await run({ [REBALANCE_SHARDS_ENABLED_STATE_KEY]: false });

      expect(mockClearShardConditions).toHaveBeenCalledTimes(1);
      expect(result.state).toEqual({
        shardingMode: 'switch_off',
        [REBALANCE_SHARDS_ENABLED_STATE_KEY]: true,
        [REBALANCE_SHARDS_PINS_CLEARED_STATE_KEY]: false,
        [REBALANCE_SHARDS_PIN_CLEAR_ATTEMPTS_STATE_KEY]: 0,
      });
    });

    it('does not clobber a mid-run kill-switch PUT when returning state', async () => {
      mockTaskManagerStart.get.mockResolvedValue({
        state: { [REBALANCE_SHARDS_ENABLED_STATE_KEY]: false, extra: 1 },
      } as never);
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([]);

      const result = await run({ keep: 1 });

      expect(result.state).toEqual({
        shardingMode: 'active',
        [REBALANCE_SHARDS_ENABLED_STATE_KEY]: false,
        extra: 1,
        [REBALANCE_SHARDS_PINS_CLEARED_STATE_KEY]: false,
        [REBALANCE_SHARDS_PIN_CLEAR_ATTEMPTS_STATE_KEY]: 0,
      });
    });

    it('early-exits and does not read agents when there are no private locations', async () => {
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([]);
      const getAgentInfo = jest.spyOn(getAgentInfoModule, 'getAgentInfo');

      const result = await run({ foo: 1 });

      expect(getAgentInfo).not.toHaveBeenCalled();
      expect(mockRebalanceShards).not.toHaveBeenCalled();
      expect(result.state).toEqual({
        shardingMode: 'active',
        foo: 1,
        [REBALANCE_SHARDS_PINS_CLEARED_STATE_KEY]: false,
        [REBALANCE_SHARDS_PIN_CLEAR_ATTEMPTS_STATE_KEY]: 0,
      });
    });

    it('clears agent pins and skips rebalance without an Enterprise license', async () => {
      mockGetLicense.mockResolvedValue(
        licenseMock.createLicense({ license: { type: 'platinum' } })
      );
      const getPrivateLocationsSpy = jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations');

      const result = await run({ [REBALANCE_SHARDS_ENABLED_STATE_KEY]: true });

      expect(mockClearShardConditions).toHaveBeenCalledTimes(1);
      expect(getPrivateLocationsSpy).not.toHaveBeenCalled();
      expect(mockRebalanceShards).not.toHaveBeenCalled();
      expect(result.state).toEqual(
        expect.objectContaining({ [REBALANCE_SHARDS_PINS_CLEARED_STATE_KEY]: true })
      );
    });

    it.each([
      ['cannot be read', () => mockGetLicense.mockRejectedValue(new Error('es unavailable'))],
      [
        'is unavailable',
        () =>
          mockGetLicense.mockResolvedValue({
            isAvailable: false,
            isActive: false,
            hasAtLeast: () => false,
          }),
      ],
    ])('leaves pins untouched for the cycle when the license %s', async (_label, arrange) => {
      arrange();
      const getPrivateLocationsSpy = jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations');

      const result = await run({ keep: 1, [REBALANCE_SHARDS_ENABLED_STATE_KEY]: true });

      expect(mockClearShardConditions).not.toHaveBeenCalled();
      expect(getPrivateLocationsSpy).not.toHaveBeenCalled();
      expect(mockRebalanceShards).not.toHaveBeenCalled();
      expect(result.state).toEqual({ keep: 1, [REBALANCE_SHARDS_ENABLED_STATE_KEY]: true });
    });

    it('does not drain again on later unlicensed cycles once pins are cleared', async () => {
      mockGetLicense.mockResolvedValue(licenseMock.createLicense({ license: { type: 'basic' } }));

      await run({
        [REBALANCE_SHARDS_ENABLED_STATE_KEY]: true,
        [REBALANCE_SHARDS_PINS_CLEARED_STATE_KEY]: true,
      });

      expect(mockClearShardConditions).not.toHaveBeenCalled();
      expect(mockRebalanceShards).not.toHaveBeenCalled();
    });

    it('rebalances a healthy location, passing healthy/recovery agents and capacities', async () => {
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([location()]);
      jest.spyOn(getAgentInfoModule, 'getAgentInfo').mockResolvedValue(
        new Map([
          ['agent-1', agentInfo(NOW, 2048, true)],
          ['agent-2', agentInfo(NOW, null)],
        ])
      );
      mockRebalanceShards.mockResolvedValue(rebalanceResult({ total: 5, moved: 2 }));

      // agent-1 has a long-standing healthy streak → recovery-eligible; agent-2
      // is freshly healthy this run → healthy but not yet recovery-eligible.
      const prior = { [healthySinceKey('ap-1', 'agent-1')]: NOW - RECOVERY_STABILITY_MS - 1 };
      const result = await run({ healthySince: prior });

      expect(mockRebalanceShards).toHaveBeenCalledWith({
        location: { id: 'loc-1', label: 'Location 1', agentPolicyId: 'ap-1' },
        healthyAgentIds: ['agent-1', 'agent-2'],
        recoveryAgentIds: ['agent-1'],
        browserAgentIds: ['agent-1'],
        capacities: new Map([['agent-1', 2048]]),
        signal: expect.any(AbortSignal),
      });
      // healthy streaks are persisted into the returned state for the next run
      expect(result.state.healthySince).toEqual({
        [healthySinceKey('ap-1', 'agent-1')]: NOW - RECOVERY_STABILITY_MS - 1,
        [healthySinceKey('ap-1', 'agent-2')]: NOW,
      });
      expect(result.state[REBALANCE_SHARDS_PINS_CLEARED_STATE_KEY]).toBe(false);
      expect(result.state[REBALANCE_SHARDS_PIN_CLEAR_ATTEMPTS_STATE_KEY]).toBe(0);
    });

    it('skips the data-plane liveness query when every agent is fresh', async () => {
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([location()]);
      jest
        .spyOn(getAgentInfoModule, 'getAgentInfo')
        .mockResolvedValue(new Map([['agent-1', agentInfo(NOW)]]));
      const getActive = jest.spyOn(getActiveAgentIdsModule, 'getRecentlyActiveAgentIds');

      await run();

      expect(getActive).not.toHaveBeenCalled();
      expect(mockRebalanceShards).toHaveBeenCalledTimes(1);
    });

    it('keeps a stale-check-in agent that the liveness query proves active', async () => {
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([location()]);
      jest
        .spyOn(getAgentInfoModule, 'getAgentInfo')
        .mockResolvedValue(new Map([['agent-1', agentInfo(NOW - STALE_CHECKIN_MS - 1)]]));
      const getActive = jest
        .spyOn(getActiveAgentIdsModule, 'getRecentlyActiveAgentIds')
        .mockResolvedValue(new Set(['agent-1']));

      await run();

      expect(getActive).toHaveBeenCalledTimes(1);
      expect(mockLogger.warn).not.toHaveBeenCalled();
      expect(mockRebalanceShards).toHaveBeenCalledWith(
        expect.objectContaining({ healthyAgentIds: ['agent-1'] })
      );
    });

    it('warns and skips the rebalance when a location has no healthy agents', async () => {
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([location()]);
      jest
        .spyOn(getAgentInfoModule, 'getAgentInfo')
        .mockResolvedValue(new Map([['agent-1', agentInfo(NOW - STALE_CHECKIN_MS - 1)]]));
      jest.spyOn(getActiveAgentIdsModule, 'getRecentlyActiveAgentIds').mockResolvedValue(new Set());

      await run();

      expect(mockLogger.warn).toHaveBeenCalledWith(expect.stringContaining('No healthy agents'));
      expect(mockRebalanceShards).not.toHaveBeenCalled();
    });

    it('warns once while a location stays without healthy agents, then warns again after recovery', async () => {
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([location()]);
      const getAgentInfo = jest
        .spyOn(getAgentInfoModule, 'getAgentInfo')
        .mockResolvedValue(new Map([['agent-1', agentInfo(NOW - STALE_CHECKIN_MS - 1)]]));
      jest.spyOn(getActiveAgentIdsModule, 'getRecentlyActiveAgentIds').mockResolvedValue(new Set());

      const first = await run();
      expect(mockLogger.warn).toHaveBeenCalledTimes(1);

      mockLogger.warn.mockClear();
      mockLogger.debug.mockClear();
      const second = await run(first.state);
      expect(mockLogger.warn).not.toHaveBeenCalled();
      expect(mockLogger.debug).toHaveBeenCalledWith(expect.stringContaining('No healthy agents'));

      getAgentInfo.mockResolvedValueOnce(new Map([['agent-1', agentInfo(NOW)]]));
      const recovered = await run(second.state);
      expect(mockLogger.warn).not.toHaveBeenCalled();

      await run(recovered.state);
      expect(mockLogger.warn).toHaveBeenCalledTimes(1);
      expect(mockLogger.warn).toHaveBeenCalledWith(expect.stringContaining('No healthy agents'));
    });

    it('isolates a failing location and still processes the others', async () => {
      jest
        .spyOn(getPrivateLocationsModule, 'getPrivateLocations')
        .mockResolvedValue([
          location({ id: 'loc-a', agentPolicyId: 'ap-a' }),
          location({ id: 'loc-b', agentPolicyId: 'ap-b' }),
        ]);
      jest
        .spyOn(getAgentInfoModule, 'getAgentInfo')
        .mockRejectedValueOnce(new Error('fleet boom'))
        .mockResolvedValueOnce(new Map([['agent-1', agentInfo(NOW)]]));

      await run();

      expect(mockRebalanceShards).toHaveBeenCalledTimes(1);
      expect(mockRebalanceShards).toHaveBeenCalledWith(
        expect.objectContaining({
          location: { id: 'loc-b', label: 'Location 1', agentPolicyId: 'ap-b' },
        })
      );
    });

    it('keeps processing later locations (and persists streaks) when rebalanceShards throws', async () => {
      jest
        .spyOn(getPrivateLocationsModule, 'getPrivateLocations')
        .mockResolvedValue([
          location({ id: 'loc-a', agentPolicyId: 'ap-a' }),
          location({ id: 'loc-b', agentPolicyId: 'ap-b' }),
        ]);
      jest
        .spyOn(getAgentInfoModule, 'getAgentInfo')
        .mockResolvedValueOnce(new Map([['agent-a', agentInfo(NOW)]]))
        .mockResolvedValueOnce(new Map([['agent-b', agentInfo(NOW)]]));
      // The first location's write fails; the second must still be rebalanced.
      mockRebalanceShards
        .mockRejectedValueOnce(new Error('bulkUpdate boom'))
        .mockResolvedValueOnce({ total: 1, moved: 1 });

      const result = await run();

      expect(mockRebalanceShards).toHaveBeenCalledTimes(2);
      expect(mockRebalanceShards).toHaveBeenLastCalledWith(
        expect.objectContaining({ healthyAgentIds: ['agent-b'] })
      );
      // Streaks for both locations survive — the failure is not propagated to the
      // outer catch (which would discard the whole run's accumulated state).
      expect(result.state.healthySince).toEqual({
        [healthySinceKey('ap-a', 'agent-a')]: NOW,
        [healthySinceKey('ap-b', 'agent-b')]: NOW,
      });
      expect(result.state[REBALANCE_SHARDS_PINS_CLEARED_STATE_KEY]).toBe(false);
      expect(result.state[REBALANCE_SHARDS_PIN_CLEAR_ATTEMPTS_STATE_KEY]).toBe(0);
    });

    it('does not throw when getPrivateLocations fails; returns the prior state', async () => {
      jest
        .spyOn(getPrivateLocationsModule, 'getPrivateLocations')
        .mockRejectedValue(new Error('so boom'));

      const result = await run({ keep: 1 });

      expect(mockLogger.error).toHaveBeenCalled();
      expect(result.state).toEqual({ keep: 1, shardingMode: 'active' });
    });

    it('throws without work when the task signal is already aborted', async () => {
      const abortController = new AbortController();
      abortController.abort();
      const getLocations = jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations');

      await expect(run({ keep: 1 }, abortController.signal)).rejects.toThrow();

      expect(getLocations).not.toHaveBeenCalled();
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('stops after the current location when the task is cancelled and does not treat abort as a location failure', async () => {
      const abortController = new AbortController();
      jest
        .spyOn(getPrivateLocationsModule, 'getPrivateLocations')
        .mockResolvedValue([
          location({ id: 'loc-a', agentPolicyId: 'ap-a' }),
          location({ id: 'loc-b', agentPolicyId: 'ap-b' }),
        ]);
      const getAgentInfo = jest
        .spyOn(getAgentInfoModule, 'getAgentInfo')
        .mockResolvedValue(new Map([['agent-1', agentInfo(NOW)]]));
      mockRebalanceShards.mockImplementation(async () => {
        abortController.abort();
        return { total: 0, moved: 0 };
      });

      await expect(run({ keep: 1 }, abortController.signal)).rejects.toThrow();

      expect(mockRebalanceShards).toHaveBeenCalledTimes(1);
      expect(getAgentInfo).toHaveBeenCalledTimes(1);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('passes the task signal into agent listing, the liveness query, and rebalance writes', async () => {
      const abortController = new AbortController();
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([location()]);
      const getAgentInfo = jest
        .spyOn(getAgentInfoModule, 'getAgentInfo')
        .mockResolvedValue(new Map([['agent-1', agentInfo(NOW - STALE_CHECKIN_MS - 1)]]));
      const getActive = jest
        .spyOn(getActiveAgentIdsModule, 'getRecentlyActiveAgentIds')
        .mockResolvedValue(new Set(['agent-1']));

      await run({}, abortController.signal);

      expect(getAgentInfo).toHaveBeenCalledWith(mockServerSetup, 'ap-1', abortController.signal);
      expect(getActive).toHaveBeenCalledWith(
        mockServerSetup,
        ['agent-1'],
        STALE_DATA_MS,
        NOW,
        abortController.signal
      );
      expect(mockRebalanceShards).toHaveBeenCalledWith(
        expect.objectContaining({ signal: abortController.signal })
      );
    });
  });

  describe('pin nudge', () => {
    beforeEach(() => {
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([location()]);
      jest
        .spyOn(getAgentInfoModule, 'getAgentInfo')
        .mockResolvedValue(new Map([['agent-1', agentInfo(NOW)]]));
    });

    const agentsAt = (revision: number | null) =>
      new Map([['agent-1', agentInfo(NOW, null, false, revision)]]);

    it('bumps once the agents report the revision with the first pins', async () => {
      mockRebalanceShards.mockResolvedValue(rebalanceResult({ newlyPinned: 2 }));
      mockGetAgentPolicyRevision.mockResolvedValue(5);
      const getAgentInfo = jest
        .spyOn(getAgentInfoModule, 'getAgentInfo')
        .mockResolvedValue(agentsAt(4));

      const running = run();
      await jest.advanceTimersByTimeAsync(PIN_NUDGE_POLL_MS);
      expect(mockBumpAgentPolicyRevision).not.toHaveBeenCalled();
      getAgentInfo.mockResolvedValue(agentsAt(5));
      await jest.advanceTimersByTimeAsync(PIN_NUDGE_POLL_MS);
      await running;

      expect(mockGetAgentPolicyRevision).toHaveBeenCalledWith('ap-1');
      expect(mockBumpAgentPolicyRevision).toHaveBeenCalledTimes(1);
      expect(mockBumpAgentPolicyRevision).toHaveBeenCalledWith('ap-1');
    });

    it('bumps anyway once the wait runs out', async () => {
      mockRebalanceShards.mockResolvedValue(rebalanceResult({ newlyPinned: 1 }));
      mockGetAgentPolicyRevision.mockResolvedValue(5);
      jest.spyOn(getAgentInfoModule, 'getAgentInfo').mockResolvedValue(agentsAt(4));

      const running = run();
      await jest.advanceTimersByTimeAsync(PIN_NUDGE_MAX_WAIT_MS - PIN_NUDGE_POLL_MS);
      expect(mockBumpAgentPolicyRevision).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(PIN_NUDGE_POLL_MS);
      await running;

      expect(mockBumpAgentPolicyRevision).toHaveBeenCalledTimes(1);
    });

    it('does not wait for an agent that left the location', async () => {
      mockRebalanceShards.mockResolvedValue(rebalanceResult({ newlyPinned: 1 }));
      mockGetAgentPolicyRevision.mockResolvedValue(5);
      jest
        .spyOn(getAgentInfoModule, 'getAgentInfo')
        .mockResolvedValueOnce(agentsAt(4))
        .mockResolvedValue(new Map());

      const running = run();
      await jest.advanceTimersByTimeAsync(PIN_NUDGE_POLL_MS);
      await running;

      expect(mockBumpAgentPolicyRevision).toHaveBeenCalledTimes(1);
    });

    it('logs a failed bump and does not retry it', async () => {
      mockRebalanceShards.mockResolvedValue(rebalanceResult({ newlyPinned: 1 }));
      mockBumpAgentPolicyRevision.mockRejectedValue(new Error('conflict'));

      const running = run();
      await jest.advanceTimersByTimeAsync(PIN_NUDGE_POLL_MS);
      await running;
      mockRebalanceShards.mockResolvedValue(rebalanceResult());
      await run();

      expect(mockBumpAgentPolicyRevision).toHaveBeenCalledTimes(1);
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Failed to nudge agent policy ap-1: conflict')
      );
    });

    it('does not bump for moves between agents', async () => {
      mockRebalanceShards.mockResolvedValue(rebalanceResult({ moved: 3, failedOver: 3 }));

      await run();

      expect(mockGetAgentPolicyRevision).not.toHaveBeenCalled();
      expect(mockBumpAgentPolicyRevision).not.toHaveBeenCalled();
    });
  });

  describe('sharding telemetry', () => {
    const SNAPSHOT_STATE = { snapshotAt: { 'loc-1': NOW } };
    const eventsOf = (eventType: string) =>
      mockReportEvent.mock.calls.filter(([type]) => type === eventType).map(([, event]) => event);

    const givenHealthyLocation = () => {
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([location()]);
      jest.spyOn(getAgentInfoModule, 'getAgentInfo').mockResolvedValue(
        new Map([
          ['agent-1', agentInfo(NOW)],
          ['agent-2', agentInfo(NOW)],
        ])
      );
    };

    it('reports nothing in steady state', async () => {
      givenHealthyLocation();
      mockRebalanceShards.mockResolvedValue(rebalanceResult({ total: 4 }));

      await run({
        ...SNAPSHOT_STATE,
        healthySince: {
          [healthySinceKey('ap-1', 'agent-1')]: NOW - 1,
          [healthySinceKey('ap-1', 'agent-2')]: NOW - 1,
        },
      });

      expect(mockReportEvent).not.toHaveBeenCalled();
    });

    it('reports a failover with hashed location id and agent/monitor counts', async () => {
      givenHealthyLocation();
      mockRebalanceShards.mockResolvedValue(
        rebalanceResult({ total: 4, moved: 2, failedOver: 2, failed: 1 })
      );

      await run({
        ...SNAPSHOT_STATE,
        healthySince: {
          [healthySinceKey('ap-1', 'agent-1')]: NOW - 1,
          [healthySinceKey('ap-1', 'agent-2')]: NOW - 1,
          [healthySinceKey('ap-1', 'agent-3')]: NOW - 1,
        },
      });

      const [event] = eventsOf(PL_REBALANCE_EVENT_TYPE);
      expect(event).toEqual(
        expect.objectContaining({
          reason: 'failover',
          agentsTotal: 2,
          agentsHealthy: 2,
          agentsEvicted: 1,
          monitorsTotal: 4,
          monitorsMoved: 2,
          monitorsFailedOver: 2,
          moveFailures: 1,
          stackVersion: '9.6.0',
        })
      );
      expect(event.locationHash).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(event)).not.toContain('loc-1');
    });

    it('reports a location without healthy agents once, not every run', async () => {
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([location()]);
      jest
        .spyOn(getAgentInfoModule, 'getAgentInfo')
        .mockResolvedValue(new Map([['agent-1', agentInfo(NOW - STALE_CHECKIN_MS - 1)]]));
      jest.spyOn(getActiveAgentIdsModule, 'getRecentlyActiveAgentIds').mockResolvedValue(new Set());

      const first = await run(SNAPSHOT_STATE);
      await run({ ...SNAPSHOT_STATE, ...first.state });

      expect(eventsOf(PL_REBALANCE_EVENT_TYPE)).toEqual([
        expect.objectContaining({ reason: 'no_healthy_agents', agentsTotal: 1, agentsStale: 1 }),
      ]);
    });

    it('reports recovery when a location returns from having no healthy agents', async () => {
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([location()]);
      jest
        .spyOn(getAgentInfoModule, 'getAgentInfo')
        .mockResolvedValueOnce(new Map([['agent-1', agentInfo(NOW - STALE_CHECKIN_MS - 1)]]));
      jest.spyOn(getActiveAgentIdsModule, 'getRecentlyActiveAgentIds').mockResolvedValue(new Set());
      const first = await run(SNAPSHOT_STATE);

      givenHealthyLocation();
      mockRebalanceShards.mockResolvedValue(rebalanceResult({ total: 4 }));
      await run({ ...SNAPSHOT_STATE, ...first.state });

      expect(eventsOf(PL_REBALANCE_EVENT_TYPE)).toEqual([
        expect.objectContaining({ reason: 'no_healthy_agents' }),
        expect.objectContaining({ reason: 'recovery', agentsRecovered: 2 }),
      ]);
    });

    it('retries a failed location snapshot instead of waiting 24h', async () => {
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([location()]);
      jest.spyOn(getAgentInfoModule, 'getAgentInfo').mockRejectedValueOnce(new Error('boom'));

      const first = await run();
      expect(first.state.snapshotAt).toEqual({});

      givenHealthyLocation();
      mockRebalanceShards.mockResolvedValue(rebalanceResult({ total: 4 }));
      await run({ ...first.state });

      expect(eventsOf(PL_SHARDING_SNAPSHOT_EVENT_TYPE)).toHaveLength(1);
    });

    it('persists the mode when listing locations fails so the change is not re-reported', async () => {
      jest
        .spyOn(getPrivateLocationsModule, 'getPrivateLocations')
        .mockRejectedValue(new Error('so down'));
      mockGetLicense.mockResolvedValue(licenseMock.createLicense({ license: { type: 'basic' } }));
      mockClearShardConditions.mockResolvedValue({ cleared: 0, failed: 0 });
      jest
        .spyOn(getPrivateLocationsModule, 'getPrivateLocations')
        .mockRejectedValue(new Error('x'));

      const first = await run({ shardingMode: 'active' });

      expect(first.state.shardingMode).toBe('unlicensed');
    });

    it('does not report agent churn when no monitors failed over or moved', async () => {
      givenHealthyLocation();
      mockRebalanceShards.mockResolvedValue(rebalanceResult({ total: 4 }));

      await run({
        ...SNAPSHOT_STATE,
        healthySince: {
          [healthySinceKey('ap-1', 'agent-1')]: NOW - 1,
          [healthySinceKey('ap-1', 'agent-3')]: NOW - 1,
        },
      });

      expect(eventsOf(PL_REBALANCE_EVENT_TYPE)).toEqual([]);
    });

    it('reports recovery when a returning agent crosses RECOVERY_STABILITY_MS and receives monitors', async () => {
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([location()]);
      const getAgentInfo = jest.spyOn(getAgentInfoModule, 'getAgentInfo').mockResolvedValue(
        new Map([
          ['agent-1', agentInfo(NOW)],
          ['agent-2', agentInfo(NOW)],
        ])
      );
      mockRebalanceShards.mockResolvedValueOnce(rebalanceResult({ total: 4, moved: 0 }));

      // agent-2 just returned; hysteresis prevents moves on this run.
      const first = await run({
        ...SNAPSHOT_STATE,
        healthySince: {
          [healthySinceKey('ap-1', 'agent-1')]: NOW - RECOVERY_STABILITY_MS - 60_000,
        },
      });
      expect(eventsOf(PL_REBALANCE_EVENT_TYPE)).toEqual([]);

      // Advance past RECOVERY_STABILITY_MS: agent-2 becomes recovery-eligible and takes monitors.
      const afterHysteresis = NOW + RECOVERY_STABILITY_MS;
      jest.setSystemTime(afterHysteresis);
      getAgentInfo.mockResolvedValue(
        new Map([
          ['agent-1', agentInfo(afterHysteresis)],
          ['agent-2', agentInfo(afterHysteresis)],
        ])
      );
      mockRebalanceShards.mockResolvedValueOnce(rebalanceResult({ total: 4, moved: 2 }));

      await run({ ...first.state, snapshotAt: { 'loc-1': afterHysteresis } });

      expect(eventsOf(PL_REBALANCE_EVENT_TYPE)).toEqual([
        expect.objectContaining({
          reason: 'recovery',
          monitorsMoved: 2,
          agentsRecoveryEligible: 2,
        }),
      ]);
    });

    it('reports a location error once with stage and code, not every run', async () => {
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([location()]);
      const boom = Object.assign(new Error('fleet timeout'), { code: 'ETIMEDOUT' });
      jest.spyOn(getAgentInfoModule, 'getAgentInfo').mockRejectedValue(boom);

      const first = await run(SNAPSHOT_STATE);
      await run({ ...SNAPSHOT_STATE, ...first.state });

      expect(eventsOf(PL_REBALANCE_EVENT_TYPE)).toEqual([
        expect.objectContaining({
          reason: 'error',
          errorStage: 'get_agents',
          errorCode: 'ETIMEDOUT',
        }),
      ]);
    });

    it('reports rebalance_writes as errorStage when rebalanceShards fails', async () => {
      givenHealthyLocation();
      mockRebalanceShards.mockRejectedValueOnce({ statusCode: 503, message: 'unavailable' });

      await run(SNAPSHOT_STATE);

      expect(eventsOf(PL_REBALANCE_EVENT_TYPE)).toEqual([
        expect.objectContaining({
          reason: 'error',
          errorStage: 'rebalance_writes',
          errorCode: 'http_503',
        }),
      ]);
    });

    it('emits the daily snapshot when due and not again within 24h', async () => {
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([location()]);
      jest.spyOn(getAgentInfoModule, 'getAgentInfo').mockResolvedValue(
        new Map([
          ['agent-1', agentInfo(NOW, null, true)],
          ['agent-2', agentInfo(NOW, null, false)],
        ])
      );
      mockRebalanceShards.mockResolvedValue(
        rebalanceResult({
          total: 10,
          browserMonitors: 4,
          monitorsPerAgent: { 'agent-1': 8, 'agent-2': 2 },
        })
      );

      const first = await run();
      await run({ ...first.state });

      expect(eventsOf(PL_SHARDING_SNAPSHOT_EVENT_TYPE)).toEqual([
        expect.objectContaining({
          agentsTotal: 2,
          agentsHealthy: 2,
          agentsBrowserCapable: 1,
          monitorsTotal: 10,
          browserMonitors: 4,
          monitorsPerAgentMin: 2,
          monitorsPerAgentMax: 8,
          skewRatio: 1.6,
        }),
      ]);
      expect(first.state.snapshotAt).toEqual({ 'loc-1': NOW });
    });

    it('skips pin_drain telemetry when no pins were cleared or failed', async () => {
      mockGetLicense.mockResolvedValue(licenseMock.createLicense({ license: { type: 'basic' } }));
      mockClearShardConditions.mockResolvedValue({ cleared: 0, failed: 0 });

      await run();

      expect(eventsOf(PL_SHARDING_STATE_EVENT_TYPE)).toEqual([]);
    });

    it('reports mode changes and the pin drain when the license is lost', async () => {
      mockGetLicense.mockResolvedValue(licenseMock.createLicense({ license: { type: 'basic' } }));
      mockClearShardConditions.mockResolvedValue({ cleared: 3, failed: 1 });

      await run({ shardingMode: 'active' });

      expect(eventsOf(PL_SHARDING_STATE_EVENT_TYPE)).toEqual([
        expect.objectContaining({
          event: 'mode_changed',
          mode: 'unlicensed',
          previousMode: 'active',
        }),
        expect.objectContaining({
          event: 'pin_drain',
          mode: 'unlicensed',
          pinsCleared: 3,
          pinsFailed: 1,
          drainAttempt: 1,
        }),
      ]);
    });

    it('does not report a mode change on the first observed run', async () => {
      jest.spyOn(getPrivateLocationsModule, 'getPrivateLocations').mockResolvedValue([]);

      await run();

      expect(eventsOf(PL_SHARDING_STATE_EVENT_TYPE)).toEqual([]);
    });

    it('keeps rebalancing when reporting throws', async () => {
      givenHealthyLocation();
      mockRebalanceShards.mockResolvedValue(rebalanceResult({ total: 2, moved: 1 }));
      mockReportEvent.mockImplementation(() => {
        throw new Error('ebt down');
      });

      await expect(run()).resolves.toBeDefined();
      expect(mockRebalanceShards).toHaveBeenCalledTimes(1);
      mockReportEvent.mockReset();
    });
  });

  describe('runRebalanceShardsTaskSoon', () => {
    it('asks task manager to run the task soon', async () => {
      await runRebalanceShardsTaskSoon({ server: mockServerSetup });
      expect(mockTaskManagerStart.runSoon).toHaveBeenCalledWith(REBALANCE_SHARDS_TASK_ID);
    });
  });
});
