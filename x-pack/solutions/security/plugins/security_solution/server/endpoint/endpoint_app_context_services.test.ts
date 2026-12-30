/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { securityMock } from '@kbn/security-plugin/server/mocks';
import { asSpaceId } from '@kbn/core-spaces-common';
import { FLEET_ENDPOINT_PACKAGE } from '@kbn/fleet-plugin/common';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { TaskAlreadyRunningError } from '@kbn/task-manager-plugin/server';
import type { ConcreteTaskInstance } from '@kbn/task-manager-plugin/server';
import {
  EndpointAppContextService,
  METADATA_TRANSFORMS_CHECK_DELAY_MS,
  METADATA_TRANSFORMS_CHECK_MAX_RETRIES,
} from './endpoint_app_context_services';
import {
  EndpointAppContentServicesNotSetUpError,
  EndpointAppContentServicesNotStartedError,
} from './errors';
import {
  createMockEndpointAppContextServiceSetupContract,
  createMockEndpointAppContextServiceStartContract,
} from './mocks';
import { CHECK_METADATA_TRANSFORMS_TASK_ID } from './lib/metadata/check_metadata_transforms_task';
import type { ResponseActionsClient } from './services';
import { SavedObjectsClientFactory } from './services/saved_objects';

// Keep the real `./services` module, but replace the response actions client factory so tests can
// assert exactly what `getInternalResponseActionsClient()` hands it.
jest.mock('./services', () => ({
  ...jest.requireActual('./services'),
  getResponseActionsClient: jest.fn(),
}));

import { getResponseActionsClient } from './services';

describe('test endpoint app context services', () => {
  it('should return undefined on getManifestManager if dependencies are not enabled', async () => {
    const endpointAppContextService = new EndpointAppContextService();
    expect(endpointAppContextService.getManifestManager()).toEqual(undefined);
  });

  describe('isCcsEnabled', () => {
    let service: EndpointAppContextService;
    let startContract: ReturnType<typeof createMockEndpointAppContextServiceStartContract>;
    let isUsingRemoteOutputMock: jest.Mock;
    let loggerFactory = loggingSystemMock.create();

    const remoteInfoMock = () => startContract.esClient.cluster.remoteInfo as unknown as jest.Mock;
    const checkFailureLogs = (level: 'warn' | 'debug') =>
      loggingSystemMock
        .collect(loggerFactory)
        [level].filter(([message]) => String(message).startsWith('Failed to check remote'));

    const startService = (defendRemoteOutputCcs: boolean) => {
      const base = createMockEndpointAppContextServiceStartContract();
      isUsingRemoteOutputMock = jest.fn().mockResolvedValue(true);
      startContract = {
        ...base,
        fleetStartServices: {
          ...base.fleetStartServices,
          agentPolicyService: {
            ...base.fleetStartServices.agentPolicyService,
            isPackageUsingRemoteElasticsearchOutput: isUsingRemoteOutputMock,
          },
        },
        experimentalFeatures: { ...base.experimentalFeatures, defendRemoteOutputCcs },
      };
      loggerFactory = loggingSystemMock.create();
      service.setup({ ...createMockEndpointAppContextServiceSetupContract(), loggerFactory });
      service.start(startContract);
    };

    beforeEach(() => {
      service = new EndpointAppContextService();
    });

    afterEach(() => {
      service.stop();
    });

    it('returns false without calling Fleet or remoteInfo when the feature flag is disabled', async () => {
      startService(false);

      expect(await service.isCcsEnabled()).toBe(false);
      expect(isUsingRemoteOutputMock).not.toHaveBeenCalled();
      expect(remoteInfoMock()).not.toHaveBeenCalled();
    });

    it('returns false when no Defend policy uses a remote Elasticsearch output', async () => {
      startService(true);
      isUsingRemoteOutputMock.mockResolvedValue(false);
      remoteInfoMock().mockResolvedValue({ remote_a: { connected: true } });

      expect(await service.isCcsEnabled()).toBe(false);
      expect(isUsingRemoteOutputMock).toHaveBeenCalledWith(FLEET_ENDPOINT_PACKAGE);
    });

    it('returns true when a Defend policy uses a remote output and a remote cluster is connected', async () => {
      startService(true);
      remoteInfoMock().mockResolvedValue({ remote_a: { connected: true } });

      expect(await service.isCcsEnabled()).toBe(true);
    });

    it('returns false without calling Fleet when no remote cluster is connected', async () => {
      startService(true);
      remoteInfoMock().mockResolvedValue({ remote_a: { connected: false } });

      expect(await service.isCcsEnabled()).toBe(false);
      expect(isUsingRemoteOutputMock).not.toHaveBeenCalled();
    });

    it('caches the combined result within the TTL', async () => {
      startService(true);
      remoteInfoMock().mockResolvedValue({ remote_a: { connected: true } });

      await service.isCcsEnabled();
      await service.isCcsEnabled();

      expect(isUsingRemoteOutputMock).toHaveBeenCalledTimes(1);
      expect(remoteInfoMock()).toHaveBeenCalledTimes(1);
    });

    it('caches a negative remote output result within the TTL', async () => {
      startService(true);
      isUsingRemoteOutputMock.mockResolvedValue(false);
      remoteInfoMock().mockResolvedValue({ remote_a: { connected: true } });

      expect(await service.isCcsEnabled()).toBe(false);
      expect(await service.isCcsEnabled()).toBe(false);
      expect(isUsingRemoteOutputMock).toHaveBeenCalledTimes(1);
    });

    it('shares one check between callers that miss the cache at the same time', async () => {
      startService(true);
      remoteInfoMock().mockResolvedValue({ remote_a: { connected: true } });

      expect(await Promise.all([service.isCcsEnabled(), service.isCcsEnabled()])).toEqual([
        true,
        true,
      ]);
      expect(isUsingRemoteOutputMock).toHaveBeenCalledTimes(1);
      expect(remoteInfoMock()).toHaveBeenCalledTimes(1);
    });

    it('shares a failed check, and retries on the next call', async () => {
      startService(true);
      isUsingRemoteOutputMock.mockRejectedValueOnce(new Error('transient')).mockResolvedValue(true);
      remoteInfoMock().mockResolvedValue({ remote_a: { connected: true } });

      expect(await Promise.all([service.isCcsEnabled(), service.isCcsEnabled()])).toEqual([
        false,
        false,
      ]);
      expect(await service.isCcsEnabled()).toBe(true);
      expect(isUsingRemoteOutputMock).toHaveBeenCalledTimes(2);
    });

    it('does not share nor cache a check started before resetCcsCache()', async () => {
      startService(true);
      const staleCheck = Promise.withResolvers<boolean>();
      isUsingRemoteOutputMock.mockReturnValueOnce(staleCheck.promise).mockResolvedValue(true);
      remoteInfoMock().mockResolvedValue({ remote_a: { connected: true } });

      const staleResult = service.isCcsEnabled();
      service.resetCcsCache();
      expect(await service.isCcsEnabled()).toBe(true);

      // the stale check settles last, and must not overwrite the fresh cached result
      staleCheck.resolve(false);
      expect(await staleResult).toBe(false);
      expect(await service.isCcsEnabled()).toBe(true);
      expect(isUsingRemoteOutputMock).toHaveBeenCalledTimes(2);
    });

    it('recomputes the result after resetCcsCache()', async () => {
      startService(true);
      isUsingRemoteOutputMock.mockResolvedValueOnce(false).mockResolvedValue(true);
      remoteInfoMock().mockResolvedValue({ remote_a: { connected: true } });

      expect(await service.isCcsEnabled()).toBe(false);
      service.resetCcsCache();
      expect(await service.isCcsEnabled()).toBe(true);
      expect(isUsingRemoteOutputMock).toHaveBeenCalledTimes(2);
    });

    it('does not cache a remote output check failure and retries on the next call', async () => {
      startService(true);
      isUsingRemoteOutputMock.mockRejectedValueOnce(new Error('transient')).mockResolvedValue(true);
      remoteInfoMock().mockResolvedValue({ remote_a: { connected: true } });

      expect(await service.isCcsEnabled()).toBe(false);
      expect(await service.isCcsEnabled()).toBe(true);
      expect(isUsingRemoteOutputMock).toHaveBeenCalledTimes(2);
    });

    it('warns on the first failure of a streak only, and again after a successful check', async () => {
      startService(true);
      isUsingRemoteOutputMock
        .mockRejectedValueOnce(new Error('saved objects unavailable'))
        .mockRejectedValueOnce(new Error('saved objects unavailable'))
        .mockResolvedValueOnce(true)
        .mockRejectedValueOnce(new Error('saved objects unavailable'));
      remoteInfoMock().mockResolvedValue({ remote_a: { connected: true } });

      expect(await service.isCcsEnabled()).toBe(false);
      expect(await service.isCcsEnabled()).toBe(false);
      expect(checkFailureLogs('warn')).toEqual([
        [expect.stringContaining('saved objects unavailable')],
      ]);
      expect(checkFailureLogs('debug')).toHaveLength(1);

      expect(await service.isCcsEnabled()).toBe(true);
      service.resetCcsCache();
      expect(await service.isCcsEnabled()).toBe(false);
      expect(checkFailureLogs('warn')).toHaveLength(2);
    });

    it('does not cache a transient remoteInfo failure and retries on the next call', async () => {
      startService(true);
      remoteInfoMock()
        .mockRejectedValueOnce(new Error('transient'))
        .mockResolvedValue({ remote_a: { connected: true } });

      // first call hits the transient failure -> false, and must NOT be cached
      expect(await service.isCcsEnabled()).toBe(false);
      expect(isUsingRemoteOutputMock).not.toHaveBeenCalled();
      // next call retries instead of serving the stale false, and sees the recovered remote
      expect(await service.isCcsEnabled()).toBe(true);
      expect(remoteInfoMock()).toHaveBeenCalledTimes(2);
    });
  });

  describe('requestMetadataTransformsCheck', () => {
    let service: EndpointAppContextService;

    const startService = (taskManager?: ReturnType<typeof taskManagerMock.createStart>) => {
      service.setup(createMockEndpointAppContextServiceSetupContract());
      service.start({ ...createMockEndpointAppContextServiceStartContract(), taskManager });
    };

    // by default the task is stored with task state v2, which never holds a request back
    const createTaskManager = (task: Partial<ConcreteTaskInstance> = { stateVersion: 2 }) => {
      const taskManager = taskManagerMock.createStart();
      taskManager.get.mockResolvedValue(
        taskManagerMock.createTask({ id: CHECK_METADATA_TRANSFORMS_TASK_ID, ...task })
      );
      return taskManager;
    };

    beforeEach(() => {
      jest.useFakeTimers();
      service = new EndpointAppContextService();
    });

    afterEach(() => {
      service.stop();
      jest.useRealTimers();
    });

    it('merges requests within the delay window into a single task run', async () => {
      const taskManager = createTaskManager();
      startService(taskManager);

      service.requestMetadataTransformsCheck();
      service.requestMetadataTransformsCheck();
      service.requestMetadataTransformsCheck();
      await jest.advanceTimersByTimeAsync(METADATA_TRANSFORMS_CHECK_DELAY_MS - 1);

      expect(taskManager.runSoon).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(1);

      expect(taskManager.runSoon).toHaveBeenCalledTimes(1);
      expect(taskManager.runSoon).toHaveBeenCalledWith(CHECK_METADATA_TRANSFORMS_TASK_ID);
    });

    it('runs the full delay after the last request', async () => {
      const taskManager = createTaskManager();
      startService(taskManager);

      service.requestMetadataTransformsCheck();
      await jest.advanceTimersByTimeAsync(METADATA_TRANSFORMS_CHECK_DELAY_MS - 1);
      // e.g. the post-update callback of the next policy in a bulk update
      service.requestMetadataTransformsCheck();
      await jest.advanceTimersByTimeAsync(METADATA_TRANSFORMS_CHECK_DELAY_MS - 1);

      expect(taskManager.runSoon).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(1);

      expect(taskManager.runSoon).toHaveBeenCalledTimes(1);
    });

    it('retries one window later when the task is already running', async () => {
      const taskManager = createTaskManager();
      taskManager.runSoon
        .mockRejectedValueOnce(new TaskAlreadyRunningError(CHECK_METADATA_TRANSFORMS_TASK_ID))
        .mockResolvedValue({ id: CHECK_METADATA_TRANSFORMS_TASK_ID, forced: false });
      startService(taskManager);

      service.requestMetadataTransformsCheck();
      await jest.advanceTimersByTimeAsync(METADATA_TRANSFORMS_CHECK_DELAY_MS);
      expect(taskManager.runSoon).toHaveBeenCalledTimes(1);

      await jest.advanceTimersByTimeAsync(METADATA_TRANSFORMS_CHECK_DELAY_MS * 5);
      expect(taskManager.runSoon).toHaveBeenCalledTimes(2);
    });

    it('stops retrying after the maximum number of retries', async () => {
      const taskManager = createTaskManager();
      taskManager.runSoon.mockRejectedValue(
        new TaskAlreadyRunningError(CHECK_METADATA_TRANSFORMS_TASK_ID)
      );
      startService(taskManager);

      service.requestMetadataTransformsCheck();
      await jest.advanceTimersByTimeAsync(
        METADATA_TRANSFORMS_CHECK_DELAY_MS * (METADATA_TRANSFORMS_CHECK_MAX_RETRIES + 5)
      );

      expect(taskManager.runSoon).toHaveBeenCalledTimes(METADATA_TRANSFORMS_CHECK_MAX_RETRIES + 1);
    });

    it('does not retry on other runSoon errors', async () => {
      const taskManager = createTaskManager();
      taskManager.runSoon.mockRejectedValue(new Error('task not found'));
      startService(taskManager);

      expect(() => service.requestMetadataTransformsCheck()).not.toThrow();
      await jest.advanceTimersByTimeAsync(METADATA_TRANSFORMS_CHECK_DELAY_MS * 5);

      expect(taskManager.runSoon).toHaveBeenCalledTimes(1);
    });

    it('is a no-op when task manager is not available', async () => {
      startService();

      expect(() => service.requestMetadataTransformsCheck()).not.toThrow();
      await jest.advanceTimersByTimeAsync(METADATA_TRANSFORMS_CHECK_DELAY_MS);
    });

    it('cancels a pending request on stop', async () => {
      const taskManager = createTaskManager();
      startService(taskManager);

      service.requestMetadataTransformsCheck();
      service.stop();
      await jest.advanceTimersByTimeAsync(METADATA_TRANSFORMS_CHECK_DELAY_MS);

      expect(taskManager.runSoon).not.toHaveBeenCalled();
    });

    it('does not retry a task already running rejection that arrives after stop', async () => {
      const taskManager = createTaskManager();
      const { promise, reject } = Promise.withResolvers<{ id: string; forced: boolean }>();
      taskManager.runSoon.mockReturnValue(promise);
      startService(taskManager);

      service.requestMetadataTransformsCheck();
      await jest.advanceTimersByTimeAsync(METADATA_TRANSFORMS_CHECK_DELAY_MS);
      service.stop();
      reject(new TaskAlreadyRunningError(CHECK_METADATA_TRANSFORMS_TASK_ID));
      service.requestMetadataTransformsCheck();
      await jest.advanceTimersByTimeAsync(METADATA_TRANSFORMS_CHECK_DELAY_MS * 5);

      expect(taskManager.runSoon).toHaveBeenCalledTimes(1);
    });

    it.each([
      {
        name: 'not run a task stored before v2 that backs off a failed reinstall',
        task: { stateVersion: 1, reinstallAttempts: 2, restartAttempts: {}, inMinutes: 25 },
        runs: false,
      },
      {
        name: 'run a task stored before v2 whose reinstall backoff has passed',
        task: { stateVersion: 1, reinstallAttempts: 2, restartAttempts: {}, inMinutes: -1 },
        runs: true,
      },
      {
        name: 'run a task stored before v2 whose reinstall attempts are exhausted',
        task: { stateVersion: 1, reinstallAttempts: 6, restartAttempts: {}, inMinutes: 120 },
        runs: true,
      },
      {
        // the requested run is what repairs a united transform source that fails the transform
        name: 'run a task stored before v2 that backs off transform restarts',
        task: {
          stateVersion: 1,
          reinstallAttempts: 0,
          restartAttempts: { 'endpoint.metadata_united-default-1.0.0': 3 },
          inMinutes: 125,
        },
        runs: true,
      },
      {
        // v2 keeps the backoff in the state, so the requested run skips the reinstall itself
        name: 'run a v2 task that backs off a failed reinstall',
        task: { stateVersion: 2, reinstallAttempts: 2, restartAttempts: {}, inMinutes: 25 },
        runs: true,
      },
    ])('should $name', async ({ task, runs }) => {
      const { stateVersion, reinstallAttempts, restartAttempts, inMinutes } = task;
      const taskManager = createTaskManager({
        stateVersion,
        state: { reinstallAttempts, restartAttempts },
        runAt: new Date(Date.now() + inMinutes * 60000),
      });
      startService(taskManager);

      service.requestMetadataTransformsCheck();
      await jest.advanceTimersByTimeAsync(METADATA_TRANSFORMS_CHECK_DELAY_MS);

      expect(taskManager.runSoon).toHaveBeenCalledTimes(runs ? 1 : 0);
    });

    it('should run the task when it cannot be read', async () => {
      const taskManager = createTaskManager();
      taskManager.get.mockRejectedValue(new Error('saved objects unavailable'));
      startService(taskManager);

      service.requestMetadataTransformsCheck();
      await jest.advanceTimersByTimeAsync(METADATA_TRANSFORMS_CHECK_DELAY_MS);

      expect(taskManager.runSoon).toHaveBeenCalledTimes(1);
    });

    describe('pending checks of package policy updates', () => {
      it('requests the check only once the recorded update is saved', async () => {
        const taskManager = createTaskManager();
        startService(taskManager);

        service.addPendingMetadataTransformsCheck('policy-1', 'remote');
        await jest.advanceTimersByTimeAsync(METADATA_TRANSFORMS_CHECK_DELAY_MS * 2);
        expect(taskManager.runSoon).not.toHaveBeenCalled();

        service.requestPendingMetadataTransformsCheck('policy-1', 'remote');
        await jest.advanceTimersByTimeAsync(METADATA_TRANSFORMS_CHECK_DELAY_MS);
        expect(taskManager.runSoon).toHaveBeenCalledTimes(1);
      });

      it('requests nothing for a saved update without a recorded change', async () => {
        const taskManager = createTaskManager();
        startService(taskManager);

        service.addPendingMetadataTransformsCheck('policy-1', 'remote');
        service.requestPendingMetadataTransformsCheck('policy-2', 'remote');
        await jest.advanceTimersByTimeAsync(METADATA_TRANSFORMS_CHECK_DELAY_MS);

        expect(taskManager.runSoon).not.toHaveBeenCalled();
      });

      it('keeps the record when another update of the policy is saved first', async () => {
        const taskManager = createTaskManager();
        startService(taskManager);

        service.addPendingMetadataTransformsCheck('policy-1', 'remote');
        // an unrelated update of the same policy, saved with the current destination
        service.requestPendingMetadataTransformsCheck('policy-1', 'local');
        await jest.advanceTimersByTimeAsync(METADATA_TRANSFORMS_CHECK_DELAY_MS);
        expect(taskManager.runSoon).not.toHaveBeenCalled();

        service.requestPendingMetadataTransformsCheck('policy-1', 'remote');
        await jest.advanceTimersByTimeAsync(METADATA_TRANSFORMS_CHECK_DELAY_MS);
        expect(taskManager.runSoon).toHaveBeenCalledTimes(1);
      });

      it('requests a recorded check for one saved update only', async () => {
        const taskManager = createTaskManager();
        startService(taskManager);

        service.addPendingMetadataTransformsCheck('policy-1', 'remote');
        service.requestPendingMetadataTransformsCheck('policy-1', 'remote');
        await jest.advanceTimersByTimeAsync(METADATA_TRANSFORMS_CHECK_DELAY_MS);
        service.requestPendingMetadataTransformsCheck('policy-1', 'remote');
        await jest.advanceTimersByTimeAsync(METADATA_TRANSFORMS_CHECK_DELAY_MS);

        expect(taskManager.runSoon).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('CPS scoped read accessors', () => {
    let service: EndpointAppContextService;
    let startContract: ReturnType<typeof createMockEndpointAppContextServiceStartContract>;
    const request = httpServerMock.createKibanaRequest();

    const startService = (cpsActive: boolean) => {
      startContract = {
        ...createMockEndpointAppContextServiceStartContract(),
        isCpsActive: jest.fn().mockResolvedValue(cpsActive),
      };
      service.setup(createMockEndpointAppContextServiceSetupContract());
      service.start(startContract);
    };

    beforeEach(() => {
      service = new EndpointAppContextService();
    });

    afterEach(() => {
      service.stop();
    });

    it('reports CPS as inactive when the resolver resolves to false', async () => {
      startService(false);

      expect(await service.isCpsActive(request)).toBe(false);
    });

    it('returns the internal ES client when CPS is inactive', async () => {
      startService(false);

      expect(await service.getReadEsClient(request)).toBe(startContract.esClient);
      expect(startContract.clusterClient.asScoped).not.toHaveBeenCalled();
    });

    it('reads origin-only when the resolver reports no linked projects, and never scopes the cluster client', async () => {
      // Capability and feature flag may both be on; the resolver still returns false when this
      // principal can see no linked projects (or listing them failed). That must not fan out.
      startService(false);

      expect(await service.isCpsRead(request)).toBe(false);
      expect(await service.getReadEsClient(request)).toBe(startContract.esClient);
      expect(startContract.clusterClient.asScoped).not.toHaveBeenCalled();
    });

    it('reports a read with no request identity as not fanning out, whatever the flag says', async () => {
      startService(true);

      expect(await service.isCpsRead()).toBe(false);
      expect(await service.isCpsRead(request)).toBe(true);
    });

    it('returns the internal ES client when CPS is active but the caller has no request', async () => {
      startService(true);

      expect(await service.getReadEsClient()).toBe(startContract.esClient);
      expect(startContract.clusterClient.asScoped).not.toHaveBeenCalled();
    });

    it('returns a current-user client with space project routing when CPS is active', async () => {
      startService(true);

      const client = await service.getReadEsClient(request);

      expect(startContract.clusterClient.asScoped).toHaveBeenCalledWith(request, {
        projectRouting: 'space',
      });
      expect(client).toBe(startContract.clusterClient.asScoped.mock.results[0].value.asCurrentUser);
      expect(client).not.toBe(startContract.esClient);
    });

    it('scopes the search client without project routing when CPS is inactive', async () => {
      startService(false);

      await service.getScopedSearchClient(request);

      expect(startContract.dataStart.search.asScoped).toHaveBeenCalledWith(request);
    });

    it('scopes the search client with space project routing when CPS is active', async () => {
      startService(true);

      await service.getScopedSearchClient(request);

      expect(startContract.dataStart.search.asScoped).toHaveBeenCalledWith(request, {
        projectRouting: 'space',
      });
    });
  });

  describe('asScoped', () => {
    let service: EndpointAppContextService;
    let startContract: ReturnType<typeof createMockEndpointAppContextServiceStartContract>;
    const request = httpServerMock.createKibanaRequest();

    const startService = (cpsActive: boolean) => {
      startContract = {
        ...createMockEndpointAppContextServiceStartContract(),
        isCpsActive: jest.fn().mockResolvedValue(cpsActive),
      };
      service.setup(createMockEndpointAppContextServiceSetupContract());
      service.start(startContract);
    };

    beforeEach(() => {
      service = new EndpointAppContextService();
    });

    afterEach(() => {
      service.stop();
    });

    it('isCpsRead() returns false when the resolver is inactive', async () => {
      startService(false);

      expect((await service.asScoped(request)).isCpsRead()).toBe(false);
    });

    it('isCpsRead() returns true when the resolver is active and a request is present', async () => {
      startService(true);

      expect((await service.asScoped(request)).isCpsRead()).toBe(true);
    });

    it('getEsClient() returns a different client than the internal one when the resolver is active', async () => {
      startService(true);

      const scoped = await service.asScoped(request);

      expect(scoped.getEsClient()).not.toBe(startContract.esClient);
    });

    it('getSpace() delegates to getActiveSpace', async () => {
      startService(true);
      const expectedSpace = {
        id: asSpaceId('some-space'),
        name: 'Some Space',
        disabledFeatures: [],
      };
      jest.spyOn(service, 'getActiveSpace').mockResolvedValue(expectedSpace);

      const result = await (await service.asScoped(request)).getSpace();

      expect(result).toBe(expectedSpace);
      expect(service.getActiveSpace).toHaveBeenCalledWith(request);
    });
  });

  describe('getCurrentUsername', () => {
    let service: EndpointAppContextService;
    let startContract: ReturnType<typeof createMockEndpointAppContextServiceStartContract>;
    let getCurrentUserMock: jest.Mock;

    const startService = () => {
      startContract = createMockEndpointAppContextServiceStartContract();
      service.setup(createMockEndpointAppContextServiceSetupContract());
      service.start(startContract);
      getCurrentUserMock = startContract.security.authc.getCurrentUser as jest.Mock;
    };

    beforeEach(() => {
      service = new EndpointAppContextService();
    });

    afterEach(() => {
      service.stop();
    });

    it("returns the authenticated user's username for the request", () => {
      startService();
      getCurrentUserMock.mockReturnValue({ username: 'some-analyst' });

      expect(service.getCurrentUsername(httpServerMock.createKibanaRequest())).toBe('some-analyst');
      expect(getCurrentUserMock).toHaveBeenCalledTimes(1);
    });

    it("returns the 'unknown' sentinel when the request is unauthenticated", () => {
      startService();
      getCurrentUserMock.mockReturnValue(null);

      expect(service.getCurrentUsername(httpServerMock.createKibanaRequest())).toBe('unknown');
    });

    it('returns unknown when the security plugin is not available', () => {
      // no setup/start — `this.security` is null
      expect(service.getCurrentUsername(httpServerMock.createKibanaRequest())).toBe('unknown');
    });
  });

  describe('getEndpointAuthz', () => {
    let service: EndpointAppContextService;
    let startContract: ReturnType<typeof createMockEndpointAppContextServiceStartContract>;
    let fromRequest: jest.Mock;

    const startService = () => {
      startContract = createMockEndpointAppContextServiceStartContract();
      service.setup(createMockEndpointAppContextServiceSetupContract());
      service.start(startContract);
      fromRequest = startContract.fleetStartServices.authz.fromRequest as jest.Mock;
    };

    beforeEach(() => {
      service = new EndpointAppContextService();
    });

    afterEach(() => {
      service.stop();
    });

    it('does not cache by default', async () => {
      startService();
      const request = httpServerMock.createKibanaRequest();

      await service.getEndpointAuthz(request);
      await service.getEndpointAuthz(request);

      expect(fromRequest).toHaveBeenCalledTimes(2);
    });

    it('does not read from the cache when called without caching', async () => {
      startService();
      const request = httpServerMock.createKibanaRequest();

      await service.getEndpointAuthz(request, { cache: true });
      await service.getEndpointAuthz(request);

      expect(fromRequest).toHaveBeenCalledTimes(2);
    });

    it('caches the privilege resolution for the same request', async () => {
      startService();
      const request = httpServerMock.createKibanaRequest();

      await service.getEndpointAuthz(request, { cache: true });
      await service.getEndpointAuthz(request, { cache: true });

      expect(fromRequest).toHaveBeenCalledTimes(1);
      expect(fromRequest).toHaveBeenCalledWith(request);
    });

    it('resolves once for concurrent cached calls on the same request', async () => {
      startService();
      const request = httpServerMock.createKibanaRequest();

      await Promise.all([
        service.getEndpointAuthz(request, { cache: true }),
        service.getEndpointAuthz(request, { cache: true }),
      ]);

      expect(fromRequest).toHaveBeenCalledTimes(1);
    });

    it('freezes the cached result so callers cannot mutate it', async () => {
      startService();
      const request = httpServerMock.createKibanaRequest();

      const cached = await service.getEndpointAuthz(request, { cache: true });
      const uncached = await service.getEndpointAuthz(request);

      expect(Object.isFrozen(cached)).toBe(true);
      expect(Object.isFrozen(uncached)).toBe(false);
    });

    it('resolves privileges separately for different requests', async () => {
      startService();

      await service.getEndpointAuthz(httpServerMock.createKibanaRequest(), { cache: true });
      await service.getEndpointAuthz(httpServerMock.createKibanaRequest(), { cache: true });

      expect(fromRequest).toHaveBeenCalledTimes(2);
    });

    it('does not cache a rejected resolve and retries on the next call', async () => {
      startService();
      const request = httpServerMock.createKibanaRequest();
      fromRequest.mockRejectedValueOnce(new Error('transient'));

      await expect(service.getEndpointAuthz(request, { cache: true })).rejects.toThrow('transient');
      await expect(service.getEndpointAuthz(request, { cache: true })).resolves.toBeDefined();

      expect(fromRequest).toHaveBeenCalledTimes(2);
    });
  });

  describe('getInternalResponseActionsClient', () => {
    let service: EndpointAppContextService;

    const responseActionsClientFactoryMock = getResponseActionsClient as jest.Mock;
    const fakeClient = {} as ResponseActionsClient;

    const startService = () => {
      service = new EndpointAppContextService();
      const startContract = createMockEndpointAppContextServiceStartContract();
      service.setup(createMockEndpointAppContextServiceSetupContract());
      service.start(startContract);
      return startContract;
    };

    beforeEach(() => {
      responseActionsClientFactoryMock.mockReset();
      responseActionsClientFactoryMock.mockReturnValue(fakeClient);
    });

    afterEach(() => {
      service.stop();
    });

    it('defaults isAutomated to true to preserve behavior for rule-triggered actions', () => {
      startService();

      const client = service.getInternalResponseActionsClient({ spaceId: 'default' });

      expect(client).toBe(fakeClient);
      expect(responseActionsClientFactoryMock).toHaveBeenCalledTimes(1);
      const [, options] = responseActionsClientFactoryMock.mock.calls[0];
      expect(options.isAutomated).toBe(true);
    });

    it('passes isAutomated: false through to the response actions client factory', () => {
      const request = httpServerMock.createKibanaRequest();
      const startContract = startService();
      startContract.security.authc.getCurrentUser.mockReturnValue(
        securityMock.createMockAuthenticatedUser({ username: 'some-analyst' })
      );
      const getCurrentUserMock = startContract.security.authc.getCurrentUser as jest.Mock;

      const client = service.getInternalResponseActionsClient({
        spaceId: 'default',
        isAutomated: false,
        request,
      });

      expect(client).toBe(fakeClient);
      expect(responseActionsClientFactoryMock).toHaveBeenCalledTimes(1);
      const [, options] = responseActionsClientFactoryMock.mock.calls[0];
      expect(options.isAutomated).toBe(false);
      // username is derived from the request's authenticated user, never the 'elastic' default
      expect(options.username).toBe('some-analyst');
      expect(getCurrentUserMock).toHaveBeenCalledWith(request);
    });

    it('derives the unknown sentinel username when the manual-caller request has no user', () => {
      const request = httpServerMock.createKibanaRequest();
      const startContract = startService();
      startContract.security.authc.getCurrentUser.mockReturnValue(null);

      service.getInternalResponseActionsClient({
        spaceId: 'default',
        isAutomated: false,
        request,
      });

      const [, options] = responseActionsClientFactoryMock.mock.calls[0];
      // distinguishable sentinel — NOT the system user, which would misattribute the action
      expect(options.username).toBe('unknown');
    });

    it('throws if the service was not started', () => {
      service = new EndpointAppContextService();

      expect(() => service.getInternalResponseActionsClient({ spaceId: 'default' })).toThrow(
        /has not been started/
      );
      expect(responseActionsClientFactoryMock).not.toHaveBeenCalled();
    });
  });

  describe('cloud and telemetry config accessors', () => {
    it('returns the setup cloud contract and the started telemetry config provider', () => {
      const service = new EndpointAppContextService();
      const setupContract = createMockEndpointAppContextServiceSetupContract();
      const startContract = createMockEndpointAppContextServiceStartContract();
      service.setup(setupContract);
      service.start(startContract);

      expect(service.getCloudSetup()).toBe(setupContract.cloud);
      expect(service.getTelemetryConfigProvider()).toBe(startContract.telemetryConfigProvider);
    });

    it('refuses getCloudSetup with the not-set-up guard before setup', () => {
      const service = new EndpointAppContextService();

      expect(() => service.getCloudSetup()).toThrow(EndpointAppContentServicesNotSetUpError);
    });

    it('refuses getTelemetryConfigProvider with the not-started guard before start', () => {
      const service = new EndpointAppContextService();
      service.setup(createMockEndpointAppContextServiceSetupContract());

      expect(() => service.getTelemetryConfigProvider()).toThrow(
        EndpointAppContentServicesNotStartedError
      );
    });
  });

  describe('after stop()', () => {
    it('keeps serving the dependencies that rules and watchers still use while Kibana shuts down', async () => {
      const service = new EndpointAppContextService();
      const startContract = createMockEndpointAppContextServiceStartContract();
      service.setup(createMockEndpointAppContextServiceSetupContract());
      service.start({
        ...startContract,
        experimentalFeatures: {
          ...startContract.experimentalFeatures,
          endpointExceptionsMovedUnderManagement: false,
        },
      });

      service.stop();

      await expect(service.isEndpointExceptionsPerPolicyEnabled()).resolves.toBe(false);
      expect(service.getInternalEsClient()).toBe(startContract.esClient);
      expect(service.savedObjects).toBeInstanceOf(SavedObjectsClientFactory);
    });
  });
});
