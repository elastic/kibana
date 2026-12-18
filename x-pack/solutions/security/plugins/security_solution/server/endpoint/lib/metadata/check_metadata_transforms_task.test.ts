/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { omit } from 'lodash';
import { errors } from '@elastic/elasticsearch';
import type { DiagnosticResult, TransportResult } from '@elastic/elasticsearch';
import type {
  TransformGetTransformResponse,
  TransformGetTransformStatsResponse,
} from '@elastic/elasticsearch/lib/api/types';
import {
  CheckMetadataTransformsTask,
  TYPE,
  VERSION,
  BASE_NEXT_ATTEMPT_DELAY,
} from './check_metadata_transforms_task';
import { createMockEndpointAppContext } from '../../mocks';
import { coreMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import type { TaskManagerSetupContract } from '@kbn/task-manager-plugin/server';
import { TaskStatus } from '@kbn/task-manager-plugin/server';
import { getDeleteTaskRunResult } from '@kbn/task-manager-plugin/server/task';
import type { CoreSetup } from '@kbn/core/server';
import type { ElasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import { TRANSFORM_STATES } from '../../../../common/constants';
import { METADATA_TRANSFORMS_PATTERN } from '../../../../common/endpoint/constants';
import type { RunResult } from '@kbn/task-manager-plugin/server/task';
import type { EsAssetReference, Installation } from '@kbn/fleet-plugin/common';
import {
  ElasticsearchAssetType,
  TRANSFORM_REMOVED_REMOTE_SOURCE_INDICES_META_KEY,
} from '@kbn/fleet-plugin/common';

import type { EndpointAppContext } from '../../types';
import type { PackagePolicy } from '@kbn/fleet-plugin/common/types/models/package_policy';
import type { PackageClient } from '@kbn/fleet-plugin/server';

const MOCK_TASK_INSTANCE = {
  id: `${TYPE}:${VERSION}`,
  runAt: new Date(),
  attempts: 0,
  ownerId: '',
  status: TaskStatus.Running,
  startedAt: new Date(),
  scheduledAt: new Date(),
  retryAt: new Date(),
  params: {},
  state: {},
  taskType: TYPE,
};
const PACKAGE_VERSION = '8.11.0';
const failedTransformId = `endpoint.metadata_united-default-${PACKAGE_VERSION}`;
const goodTransformId = `endpoint.metadata_current-default-${PACKAGE_VERSION}`;
// left behind in Elasticsearch by a previous package version, see https://github.com/elastic/kibana/issues/217503
const orphanedTransformId = 'endpoint.metadata_united-default-8.10.0';
const installedTransformAssets: EsAssetReference[] = [goodTransformId, failedTransformId].map(
  (id) => ({ id, type: ElasticsearchAssetType.transform })
);
const localMetadataCurrentIndex = 'metrics-endpoint.metadata_current_default*';
const remoteMetadataCurrentIndex = `*:${localMetadataCurrentIndex}`;
const buildUnitedTransformResponse = ({
  index,
  meta,
}: {
  index: string[];
  meta?: Record<string, unknown>;
}): TransformGetTransformResponse =>
  ({
    count: 1,
    transforms: [
      {
        id: failedTransformId,
        source: { index: [...index, '.fleet-agents*'] },
        dest: { index: '.metrics-endpoint.metadata_united_default' },
        ...(meta ? { _meta: meta } : {}),
      },
    ],
  }) as unknown as TransformGetTransformResponse;

describe('check metadata transforms task', () => {
  const { createSetup: coreSetupMock } = coreMock;
  const { createSetup: tmSetupMock, createStart: tmStartMock } = taskManagerMock;

  let mockTask: CheckMetadataTransformsTask;
  let mockCore: CoreSetup;
  let mockTaskManagerSetup: jest.Mocked<TaskManagerSetupContract>;
  let mockEndpointAppContext: EndpointAppContext;
  let getInstallationSpy: jest.SpyInstance;
  let isPackageUsingRemoteOutputMock: jest.Mock;
  beforeEach(() => {
    mockCore = coreSetupMock();
    mockTaskManagerSetup = tmSetupMock();
    mockEndpointAppContext = createMockEndpointAppContext();
    mockTask = new CheckMetadataTransformsTask({
      endpointAppContext: mockEndpointAppContext,
      core: mockCore,
      taskManager: mockTaskManagerSetup,
    });
    getInstallationSpy = jest
      .spyOn(mockEndpointAppContext.service.getInternalFleetServices().packages, 'getInstallation')
      .mockResolvedValue({
        installed_es: installedTransformAssets,
        version: PACKAGE_VERSION,
      } as Installation);
    isPackageUsingRemoteOutputMock = jest.fn().mockResolvedValue(false);
    mockEndpointAppContext.service.getInternalFleetServices().agentPolicy.isPackageUsingRemoteElasticsearchOutput =
      isPackageUsingRemoteOutputMock;
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('task lifecycle', () => {
    it('should create task', () => {
      expect(mockTask).toBeInstanceOf(CheckMetadataTransformsTask);
    });

    it('should register task', () => {
      expect(mockTaskManagerSetup.registerTaskDefinitions).toHaveBeenCalled();
    });

    it('should schedule task', async () => {
      const mockTaskManagerStart = tmStartMock();
      await mockTask.start({ taskManager: mockTaskManagerStart });
      expect(mockTaskManagerStart.ensureScheduled).toHaveBeenCalled();
    });

    it('should request a check through the endpoint service after scheduling the task', async () => {
      const mockTaskManagerStart = tmStartMock();
      await mockTask.start({ taskManager: mockTaskManagerStart });
      // the service retries the request while the task is already running
      expect(mockEndpointAppContext.service.requestMetadataTransformsCheck).toHaveBeenCalledTimes(
        1
      );
      expect(mockTaskManagerStart.runSoon).not.toHaveBeenCalled();
    });

    it('should not request a check when scheduling fails', async () => {
      const mockTaskManagerStart = tmStartMock();
      mockTaskManagerStart.ensureScheduled.mockRejectedValue(new Error('scheduling failed'));
      await mockTask.start({ taskManager: mockTaskManagerStart });
      expect(mockEndpointAppContext.service.requestMetadataTransformsCheck).not.toHaveBeenCalled();
    });
  });

  describe('task logic', () => {
    let esClient: ElasticsearchClientMock;
    beforeEach(async () => {
      const [{ elasticsearch }] = await mockCore.getStartServices();
      esClient = elasticsearch.client.asInternalUser as ElasticsearchClientMock;
      esClient.transform.getTransform.mockResponse(
        buildUnitedTransformResponse({ index: [localMetadataCurrentIndex] })
      );
    });

    // the state of the next scheduled run: the backoff kept by the previous run has passed
    const afterBackoff = (state: RunResult['state']) =>
      omit(state, ['reinstallRunAt', 'restartRunAt']);

    const runTask = async (taskInstance = MOCK_TASK_INSTANCE) => {
      const mockTaskManagerStart = tmStartMock();
      await mockTask.start({ taskManager: mockTaskManagerStart });
      const createTaskRunner =
        mockTaskManagerSetup.registerTaskDefinitions.mock.calls[0][0][TYPE].createTaskRunner;
      const taskRunner = createTaskRunner(taskManagerMock.createRunContext({ taskInstance }));
      return taskRunner.run();
    };

    const buildFailedStatsResponse = () =>
      ({
        body: {
          transforms: [
            {
              id: goodTransformId,
              state: TRANSFORM_STATES.STARTED,
            },
            {
              id: failedTransformId,
              state: TRANSFORM_STATES.FAILED,
            },
          ],
        },
      }) as unknown as TransportResult<TransformGetTransformStatsResponse>;

    const buildHealthyStatsResponse = () =>
      ({
        body: {
          transforms: [
            { id: goodTransformId, state: TRANSFORM_STATES.STARTED },
            { id: failedTransformId, state: TRANSFORM_STATES.STARTED },
          ],
        },
      }) as unknown as TransportResult<TransformGetTransformStatsResponse>;

    it('should not run if task is outdated', async () => {
      const result = await runTask({ ...MOCK_TASK_INSTANCE, id: 'old-id' });

      expect(esClient.transform.getTransformStats).not.toHaveBeenCalled();
      expect(esClient.transform.stopTransform).not.toHaveBeenCalled();
      expect(esClient.transform.startTransform).not.toHaveBeenCalled();

      expect(result).toEqual(getDeleteTaskRunResult());
    });

    describe('transforms restart', () => {
      it('should stop task if transform stats response fails', async () => {
        esClient.transform.getTransformStats.mockRejectedValue({});
        await runTask();
        expect(esClient.transform.getTransformStats).toHaveBeenCalledWith(
          {
            transform_id: METADATA_TRANSFORMS_PATTERN,
          },
          { meta: true }
        );
        expect(esClient.transform.stopTransform).not.toHaveBeenCalled();
        expect(esClient.transform.startTransform).not.toHaveBeenCalled();
      });

      it('should attempt transform restart if failing state', async () => {
        const transformStatsResponseMock = buildFailedStatsResponse();
        esClient.transform.getTransformStats.mockResponse(transformStatsResponseMock.body);

        const taskResponse = (await runTask()) as RunResult;

        expect(esClient.transform.getTransformStats).toHaveBeenCalledWith(
          {
            transform_id: METADATA_TRANSFORMS_PATTERN,
          },
          { meta: true }
        );
        expect(esClient.transform.stopTransform).toHaveBeenCalledWith({
          transform_id: failedTransformId,
          allow_no_match: true,
          wait_for_completion: true,
          force: true,
        });
        expect(esClient.transform.startTransform).toHaveBeenCalledWith({
          transform_id: failedTransformId,
        });
        expect(taskResponse?.state?.restartAttempts).toEqual({
          [goodTransformId]: 0,
          [failedTransformId]: 0,
        });
      });

      it('should not restart transforms the installation does not expect', async () => {
        const staleTransformStatsResponseMock = {
          body: {
            transforms: [
              { id: goodTransformId, state: TRANSFORM_STATES.STARTED },
              { id: failedTransformId, state: TRANSFORM_STATES.STARTED },
              { id: orphanedTransformId, state: TRANSFORM_STATES.FAILED },
            ],
          },
        } as unknown as TransportResult<TransformGetTransformStatsResponse>;
        esClient.transform.getTransformStats.mockResponse(staleTransformStatsResponseMock.body);

        const taskResponse = (await runTask()) as RunResult;

        expect(esClient.transform.stopTransform).not.toHaveBeenCalled();
        expect(esClient.transform.startTransform).not.toHaveBeenCalled();
        expect(taskResponse?.state?.restartAttempts).toEqual({
          [goodTransformId]: 0,
          [failedTransformId]: 0,
        });
      });

      it('should not restart any transform when the installation has no transform assets', async () => {
        getInstallationSpy.mockResolvedValue({
          installed_es: [],
          version: PACKAGE_VERSION,
        } as unknown as Installation);
        const transformStatsResponseMock = buildFailedStatsResponse();
        esClient.transform.getTransformStats.mockResponse(transformStatsResponseMock.body);

        const taskResponse = (await runTask()) as RunResult;

        expect(esClient.transform.stopTransform).not.toHaveBeenCalled();
        expect(esClient.transform.startTransform).not.toHaveBeenCalled();
        expect(taskResponse?.state?.restartAttempts).toEqual({});
        expect(taskResponse?.runAt).toBeUndefined();
      });

      it('should correctly track transform restart attempts', async () => {
        const transformStatsResponseMock = buildFailedStatsResponse();
        esClient.transform.getTransformStats.mockResponse(transformStatsResponseMock.body);

        esClient.transform.stopTransform.mockRejectedValueOnce({});
        let taskResponse = (await runTask()) as RunResult;
        expect(taskResponse?.state?.restartAttempts).toEqual({
          [goodTransformId]: 0,
          [failedTransformId]: 1,
        });

        esClient.transform.startTransform.mockRejectedValueOnce({});
        taskResponse = (await runTask({
          ...MOCK_TASK_INSTANCE,
          state: afterBackoff(taskResponse.state),
        })) as RunResult;
        expect(taskResponse?.state?.restartAttempts).toEqual({
          [goodTransformId]: 0,
          [failedTransformId]: 2,
        });

        taskResponse = (await runTask({
          ...MOCK_TASK_INSTANCE,
          state: afterBackoff(taskResponse.state),
        })) as RunResult;
        expect(taskResponse?.state?.restartAttempts).toEqual({
          [goodTransformId]: 0,
          [failedTransformId]: 0,
        });
      });

      it('should not restart a failed transform before the backoff has passed and keep the backoff as the next run', async () => {
        esClient.transform.getTransformStats.mockResponse(buildFailedStatsResponse().body);
        const restartRunAt = new Date(Date.now() + 30 * 60000).toISOString();

        const taskResponse = (await runTask({
          ...MOCK_TASK_INSTANCE,
          state: {
            reinstallAttempts: 0,
            driftReinstallAttempts: 0,
            restartAttempts: { [failedTransformId]: 2 },
            restartRunAt,
          },
        })) as RunResult;

        expect(esClient.transform.stopTransform).not.toHaveBeenCalled();
        expect(esClient.transform.startTransform).not.toHaveBeenCalled();
        expect(taskResponse?.state.restartAttempts).toEqual({ [failedTransformId]: 2 });
        expect(taskResponse?.state.restartRunAt).toEqual(restartRunAt);
        expect(taskResponse?.runAt).toEqual(new Date(restartRunAt));
      });

      it('should correctly back off subsequent restart attempts', async () => {
        let transformStatsResponseMock = buildFailedStatsResponse();
        esClient.transform.getTransformStats.mockResponse(transformStatsResponseMock.body);

        esClient.transform.stopTransform.mockRejectedValueOnce({});
        let taskStartedAt = new Date();
        let taskResponse = (await runTask()) as RunResult;
        // kept in the state, so a run requested before it does not restart again
        expect(taskResponse?.state.restartRunAt).toEqual(taskResponse?.runAt?.toISOString());
        let delay = BASE_NEXT_ATTEMPT_DELAY * 60000;
        let expectedRunAt = taskStartedAt.getTime() + delay;
        expect(taskResponse?.runAt?.getTime()).toBeGreaterThanOrEqual(expectedRunAt);
        // we don't have the exact timestamp it uses so give a buffer
        let expectedRunAtUpperBound = expectedRunAt + 1000;
        expect(taskResponse?.runAt?.getTime()).toBeLessThanOrEqual(expectedRunAtUpperBound);

        esClient.transform.startTransform.mockRejectedValueOnce({});
        taskStartedAt = new Date();
        taskResponse = (await runTask({
          ...MOCK_TASK_INSTANCE,
          state: afterBackoff(taskResponse.state),
        })) as RunResult;
        // should be exponential on second+ attempt
        delay = BASE_NEXT_ATTEMPT_DELAY ** 2 * 60000;
        expectedRunAt = taskStartedAt.getTime() + delay;
        expect(taskResponse?.runAt?.getTime()).toBeGreaterThanOrEqual(expectedRunAt);
        // we don't have the exact timestamp it uses so give a buffer
        expectedRunAtUpperBound = expectedRunAt + 1000;
        expect(taskResponse?.runAt?.getTime()).toBeLessThanOrEqual(expectedRunAtUpperBound);

        esClient.transform.stopTransform.mockRejectedValueOnce({});
        taskStartedAt = new Date();
        taskResponse = (await runTask({
          ...MOCK_TASK_INSTANCE,
          state: afterBackoff(taskResponse.state),
        })) as RunResult;
        // should be exponential on second+ attempt
        delay = BASE_NEXT_ATTEMPT_DELAY ** 3 * 60000;
        expectedRunAt = taskStartedAt.getTime() + delay;
        expect(taskResponse?.runAt?.getTime()).toBeGreaterThanOrEqual(expectedRunAt);
        // we don't have the exact timestamp it uses so give a buffer
        expectedRunAtUpperBound = expectedRunAt + 1000;
        expect(taskResponse?.runAt?.getTime()).toBeLessThanOrEqual(expectedRunAtUpperBound);

        taskStartedAt = new Date();
        taskResponse = (await runTask({
          ...MOCK_TASK_INSTANCE,
          state: afterBackoff(taskResponse.state),
        })) as RunResult;
        // back to base delay after success
        delay = BASE_NEXT_ATTEMPT_DELAY * 60000;
        expectedRunAt = taskStartedAt.getTime() + delay;
        expect(taskResponse?.runAt?.getTime()).toBeGreaterThanOrEqual(expectedRunAt);
        // we don't have the exact timestamp it uses so give a buffer
        expectedRunAtUpperBound = expectedRunAt + 1000;
        expect(taskResponse?.runAt?.getTime()).toBeLessThanOrEqual(expectedRunAtUpperBound);

        transformStatsResponseMock = {
          body: {
            transforms: [
              {
                id: goodTransformId,
                state: TRANSFORM_STATES.STARTED,
              },
              {
                id: failedTransformId,
                state: TRANSFORM_STATES.STARTED,
              },
            ],
          },
        } as unknown as TransportResult<TransformGetTransformStatsResponse>;
        esClient.transform.getTransformStats.mockResponse(transformStatsResponseMock.body);
        taskResponse = (await runTask({
          ...MOCK_TASK_INSTANCE,
          state: afterBackoff(taskResponse.state),
        })) as RunResult;
        // no more explicit runAt after subsequent success
        expect(taskResponse?.runAt).toBeUndefined();
      });
    });

    describe('transforms reinstall', () => {
      const transformPath = `endpoint-${PACKAGE_VERSION}/elasticsearch/transform/metadata_current/default.json`;
      let getPackageSpy: jest.SpyInstance;
      let reinstallEsAssetsSpy: jest.SpyInstance;
      let mockPackageClient: jest.Mocked<PackageClient>;

      beforeEach(() => {
        jest
          .spyOn(
            mockEndpointAppContext.service.getEndpointMetadataService(),
            'getAllEndpointPackagePolicies'
          )
          .mockResolvedValue([{} as PackagePolicy]);

        mockPackageClient = mockEndpointAppContext.service.getInternalFleetServices()
          .packages as jest.Mocked<PackageClient>;
        getPackageSpy = jest.spyOn(mockPackageClient, 'getPackage');
        reinstallEsAssetsSpy = jest.spyOn(mockPackageClient, 'reinstallEsAssets');

        const transformStatsResponseMock = {
          body: {
            transforms: [
              {
                id: goodTransformId,
                state: TRANSFORM_STATES.STARTED,
              },
            ],
            count: 1,
          },
        } as unknown as TransportResult<TransformGetTransformStatsResponse>;
        esClient.transform.getTransformStats.mockResponse(transformStatsResponseMock.body);
      });

      it('should reinstall if missing transforms', async () => {
        const expectedArgs = {
          packageInfo: { name: 'package name' },
          paths: [transformPath],
        };
        getPackageSpy.mockResolvedValue(expectedArgs);
        reinstallEsAssetsSpy.mockResolvedValue([{}]);
        await runTask();

        expect(reinstallEsAssetsSpy).toHaveBeenCalledTimes(1);
        expect(reinstallEsAssetsSpy).toHaveBeenCalledWith(
          expectedArgs.packageInfo,
          expectedArgs.paths
        );
      });

      it('should correctly track attempts on reinstall', async () => {
        reinstallEsAssetsSpy.mockRejectedValueOnce({}).mockRejectedValueOnce({});

        let taskResponse = (await runTask()) as RunResult;
        expect(taskResponse?.state.reinstallAttempts).toEqual(1);

        taskResponse = (await runTask({
          ...MOCK_TASK_INSTANCE,
          state: afterBackoff(taskResponse.state),
        })) as RunResult;
        expect(taskResponse?.state.reinstallAttempts).toEqual(2);
      });

      it('should return correct runAt', async () => {
        getPackageSpy.mockResolvedValue({
          packageInfo: { name: 'package name' },
          paths: [transformPath],
        });
        reinstallEsAssetsSpy
          .mockRejectedValueOnce([])
          .mockRejectedValueOnce([])
          .mockRejectedValueOnce([])
          .mockResolvedValueOnce([{}]);

        let taskStartedAt = new Date();
        let taskResponse = (await runTask()) as RunResult;

        expect(reinstallEsAssetsSpy).toHaveBeenCalledTimes(1);
        // kept in the state, so a run requested before it does not reinstall again
        expect(taskResponse?.state.reinstallRunAt).toEqual(taskResponse?.runAt?.toISOString());

        let delay = BASE_NEXT_ATTEMPT_DELAY * 60000;
        let expectedRunAt = taskStartedAt.getTime() + delay;
        expect(taskResponse?.runAt?.getTime()).toBeGreaterThanOrEqual(expectedRunAt);
        // we don't have the exact timestamp it uses so give a buffer
        let expectedRunAtUpperBound = expectedRunAt + 1000;
        expect(taskResponse?.runAt?.getTime()).toBeLessThanOrEqual(expectedRunAtUpperBound);

        taskStartedAt = new Date();
        taskResponse = (await runTask({
          ...MOCK_TASK_INSTANCE,
          state: afterBackoff(taskResponse.state),
        })) as RunResult;
        expect(reinstallEsAssetsSpy).toHaveBeenCalledTimes(2);

        // should be exponential on second+ attempt
        delay = BASE_NEXT_ATTEMPT_DELAY ** 2 * 60000;
        expectedRunAt = taskStartedAt.getTime() + delay;
        expect(taskResponse?.runAt?.getTime()).toBeGreaterThanOrEqual(expectedRunAt);
        // we don't have the exact timestamp it uses so give a buffer
        expectedRunAtUpperBound = expectedRunAt + 1000;
        expect(taskResponse?.runAt?.getTime()).toBeLessThanOrEqual(expectedRunAtUpperBound);

        taskStartedAt = new Date();
        taskResponse = (await runTask({
          ...MOCK_TASK_INSTANCE,
          state: afterBackoff(taskResponse.state),
        })) as RunResult;
        expect(reinstallEsAssetsSpy).toHaveBeenCalledTimes(3);

        // should be exponential on second+ attempt
        delay = BASE_NEXT_ATTEMPT_DELAY ** 3 * 60000;
        expectedRunAt = taskStartedAt.getTime() + delay;
        expect(taskResponse?.runAt?.getTime()).toBeGreaterThanOrEqual(expectedRunAt);
        // we don't have the exact timestamp it uses so give a buffer
        expectedRunAtUpperBound = expectedRunAt + 1000;
        expect(taskResponse?.runAt?.getTime()).toBeLessThanOrEqual(expectedRunAtUpperBound);

        taskStartedAt = new Date();
        taskResponse = (await runTask({
          ...MOCK_TASK_INSTANCE,
          state: afterBackoff(taskResponse.state),
        })) as RunResult;
        expect(reinstallEsAssetsSpy).toHaveBeenCalledTimes(4);

        // back to the regular interval after a successful reinstall
        expect(taskResponse?.runAt).toBeUndefined();

        const goodTransformStatsResponseMock = {
          body: {
            transforms: [
              {
                id: goodTransformId,
                state: TRANSFORM_STATES.STARTED,
              },
              {
                id: failedTransformId,
                state: TRANSFORM_STATES.STARTED,
              },
            ],
            count: 2,
          },
        } as unknown as TransportResult<TransformGetTransformStatsResponse>;
        esClient.transform.getTransformStats.mockResponse(goodTransformStatsResponseMock.body);
        taskResponse = (await runTask({
          ...MOCK_TASK_INSTANCE,
          state: afterBackoff(taskResponse.state),
        })) as RunResult;
        // same since shouldn't call it when transforms are good
        expect(reinstallEsAssetsSpy).toHaveBeenCalledTimes(4);
        // no more explicit runAt after subsequent success
        expect(taskResponse?.runAt).toBeUndefined();
      });

      it('should not reinstall before the backoff has passed and keep the backoff as the next run', async () => {
        const reinstallRunAt = new Date(Date.now() + 30 * 60000).toISOString();

        const taskResponse = (await runTask({
          ...MOCK_TASK_INSTANCE,
          state: {
            reinstallAttempts: 2,
            driftReinstallAttempts: 0,
            restartAttempts: {},
            reinstallRunAt,
          },
        })) as RunResult;

        expect(getPackageSpy).not.toHaveBeenCalled();
        expect(reinstallEsAssetsSpy).not.toHaveBeenCalled();
        expect(taskResponse?.state.reinstallAttempts).toEqual(2);
        expect(taskResponse?.state.reinstallRunAt).toEqual(reinstallRunAt);
        expect(taskResponse?.runAt).toEqual(new Date(reinstallRunAt));
      });

      it('should keep a pending reinstall as the next run when the transform stats cannot be fetched', async () => {
        esClient.transform.getTransformStats.mockRejectedValue(new Error('stats unavailable'));
        const reinstallRunAt = new Date(Date.now() + 30 * 60000).toISOString();

        const taskResponse = (await runTask({
          ...MOCK_TASK_INSTANCE,
          state: {
            reinstallAttempts: 2,
            driftReinstallAttempts: 0,
            restartAttempts: {},
            reinstallRunAt,
          },
        })) as RunResult;

        expect(taskResponse?.state.reinstallAttempts).toEqual(2);
        expect(taskResponse?.state.reinstallRunAt).toEqual(reinstallRunAt);
        expect(taskResponse?.runAt).toEqual(new Date(reinstallRunAt));
      });

      it('should not reinstall if elasticsearch has transforms the installation does not expect', async () => {
        const staleTransformStatsResponseMock = {
          body: {
            transforms: [
              { id: goodTransformId, state: TRANSFORM_STATES.STARTED },
              { id: failedTransformId, state: TRANSFORM_STATES.STARTED },
              { id: orphanedTransformId, state: TRANSFORM_STATES.STARTED },
              { id: 'endpoint.metadata_current-default-8.10.0', state: TRANSFORM_STATES.STARTED },
            ],
            count: 4,
          },
        } as unknown as TransportResult<TransformGetTransformStatsResponse>;
        esClient.transform.getTransformStats.mockResponse(staleTransformStatsResponseMock.body);

        const taskResponse = (await runTask()) as RunResult;

        expect(reinstallEsAssetsSpy).not.toHaveBeenCalled();
        expect(taskResponse?.runAt).toBeUndefined();
      });

      it('should reinstall if an expected transform is missing while a stale one is present', async () => {
        const mixedTransformStatsResponseMock = {
          body: {
            transforms: [
              { id: goodTransformId, state: TRANSFORM_STATES.STARTED },
              { id: orphanedTransformId, state: TRANSFORM_STATES.STARTED },
            ],
            count: 2,
          },
        } as unknown as TransportResult<TransformGetTransformStatsResponse>;
        esClient.transform.getTransformStats.mockResponse(mixedTransformStatsResponseMock.body);
        getPackageSpy.mockResolvedValue({
          packageInfo: { name: 'package name' },
          paths: [transformPath],
        });
        reinstallEsAssetsSpy.mockResolvedValue([{}]);

        await runTask();

        expect(reinstallEsAssetsSpy).toHaveBeenCalledTimes(1);
      });

      it('should not reinstall if the installation has no transform assets', async () => {
        getInstallationSpy.mockResolvedValue({
          installed_es: [],
          version: PACKAGE_VERSION,
        } as unknown as Installation);

        const taskResponse = (await runTask()) as RunResult;

        expect(reinstallEsAssetsSpy).not.toHaveBeenCalled();
        expect(taskResponse?.runAt).toBeUndefined();
        expect(loggingSystemMock.collect(mockEndpointAppContext.logFactory).warn).toContainEqual([
          expect.stringContaining('no metadata transforms are registered'),
        ]);
      });

      it('should not reinstall if the installation only has non metadata transform assets', async () => {
        getInstallationSpy.mockResolvedValue({
          installed_es: [
            { id: 'endpoint.some_other_transform-default', type: ElasticsearchAssetType.transform },
          ],
          version: PACKAGE_VERSION,
        } as unknown as Installation);

        await runTask();

        expect(reinstallEsAssetsSpy).not.toHaveBeenCalled();
      });

      it.each([
        {
          // the bundled package Fleet falls back on when the registry is unreachable
          name: 'transform paths of another package version',
          paths: ['endpoint-99.0.0/elasticsearch/transform/metadata_current/default.json'],
        },
        { name: 'no transform paths', paths: [] },
      ])('should not reinstall from $name and back off', async ({ paths }) => {
        getPackageSpy.mockResolvedValue({ packageInfo: { name: 'endpoint' }, paths });

        const taskResponse = (await runTask()) as RunResult;

        expect(reinstallEsAssetsSpy).not.toHaveBeenCalled();
        expect(taskResponse?.state.reinstallAttempts).toEqual(1);
        expect(taskResponse?.runAt).toBeDefined();
        expect(loggingSystemMock.collect(mockEndpointAppContext.logFactory).error).toContainEqual([
          expect.stringContaining(`[endpoint-${PACKAGE_VERSION}] are unavailable`),
        ]);
      });

      it('should return to the regular interval after a successful reinstall', async () => {
        getPackageSpy.mockResolvedValue({
          packageInfo: { name: 'package name' },
          paths: [transformPath],
        });
        reinstallEsAssetsSpy.mockRejectedValueOnce({}).mockResolvedValueOnce([{}]);

        let taskResponse = (await runTask()) as RunResult;
        expect(taskResponse?.state.reinstallAttempts).toEqual(1);
        expect(taskResponse?.runAt).toBeDefined();

        taskResponse = (await runTask({
          ...MOCK_TASK_INSTANCE,
          state: afterBackoff(taskResponse.state),
        })) as RunResult;
        expect(taskResponse?.state.reinstallAttempts).toEqual(0);
        expect(taskResponse?.runAt).toBeUndefined();
      });
    });

    describe('united transform source drift', () => {
      const transformPaths = [
        `endpoint-${PACKAGE_VERSION}/elasticsearch/transform/metadata_current/default.json`,
        `endpoint-${PACKAGE_VERSION}/elasticsearch/transform/metadata_united/default.json`,
      ];
      const packageInfo = { name: 'endpoint' };
      let reinstallEsAssetsSpy: jest.SpyInstance;

      beforeEach(() => {
        const mockPackageClient = mockEndpointAppContext.service.getInternalFleetServices()
          .packages as jest.Mocked<PackageClient>;
        const getPackageSpy: jest.SpyInstance = jest.spyOn(mockPackageClient, 'getPackage');
        getPackageSpy.mockResolvedValue({
          packageInfo,
          paths: [
            ...transformPaths,
            `endpoint-${PACKAGE_VERSION}/elasticsearch/ingest_pipeline/default.json`,
          ],
        });
        reinstallEsAssetsSpy = jest.spyOn(mockPackageClient, 'reinstallEsAssets');
        reinstallEsAssetsSpy.mockResolvedValue([{}, {}]);
        esClient.transform.getTransformStats.mockResponse(buildFailedStatsResponse().body);
        // a configured remote counts even when disconnected: with `skip_unavailable: false` it still
        // fails the transform
        (esClient.cluster.remoteInfo as unknown as jest.Mock).mockResolvedValue({
          remote_a: { connected: false },
        });
      });

      const expectRestartAttempted = () => {
        expect(esClient.transform.stopTransform).toHaveBeenCalledWith(
          expect.objectContaining({ transform_id: failedTransformId })
        );
        expect(esClient.transform.startTransform).toHaveBeenCalledWith({
          transform_id: failedTransformId,
        });
      };

      it('should reinstall all transforms when the source reads remote clusters no policy needs', async () => {
        esClient.transform.getTransform.mockResponse(
          buildUnitedTransformResponse({
            index: [localMetadataCurrentIndex, remoteMetadataCurrentIndex],
          })
        );

        esClient.transform.getTransformStats.mockResponse(buildHealthyStatsResponse().body);

        const taskResponse = (await runTask()) as RunResult;

        expect(esClient.transform.getTransform).toHaveBeenCalledWith({
          transform_id: failedTransformId,
        });
        expect(reinstallEsAssetsSpy).toHaveBeenCalledTimes(1);
        expect(reinstallEsAssetsSpy).toHaveBeenCalledWith(packageInfo, transformPaths);
        expect(esClient.transform.stopTransform).not.toHaveBeenCalled();
        expect(esClient.transform.startTransform).not.toHaveBeenCalled();
        expect(taskResponse?.state.driftReinstallAttempts).toEqual(0);
        expect(taskResponse?.state.driftReinstallRunAt).toBeUndefined();
        // a successful reinstall returns to the regular interval
        expect(taskResponse?.runAt).toBeUndefined();
        expect(loggingSystemMock.collect(mockEndpointAppContext.logFactory).info).toContainEqual([
          expect.stringContaining('reads remote clusters but no Elastic Defend policy'),
        ]);
      });

      it('should keep healthy drifted transforms when the package paths belong to another version', async () => {
        esClient.transform.getTransform.mockResponse(
          buildUnitedTransformResponse({
            index: [localMetadataCurrentIndex, remoteMetadataCurrentIndex],
          })
        );
        esClient.transform.getTransformStats.mockResponse(buildHealthyStatsResponse().body);
        // the bundled package Fleet falls back on when the registry is unreachable
        jest
          .mocked(mockEndpointAppContext.service.getInternalFleetServices().packages.getPackage)
          .mockResolvedValue({
            packageInfo,
            paths: transformPaths.map((path) => path.replace(PACKAGE_VERSION, '99.0.0')),
          } as unknown as Awaited<ReturnType<PackageClient['getPackage']>>);

        const taskResponse = (await runTask()) as RunResult;

        expect(reinstallEsAssetsSpy).not.toHaveBeenCalled();
        expect(taskResponse?.state.driftReinstallAttempts).toEqual(1);
        expect(taskResponse?.state.driftReinstallRunAt).toBeDefined();
      });

      it('should start the restart attempts over once a drift reinstall recreated the transforms', async () => {
        esClient.transform.getTransform.mockResponse(
          buildUnitedTransformResponse({
            index: [localMetadataCurrentIndex, remoteMetadataCurrentIndex],
          })
        );
        esClient.transform.getTransformStats.mockResponse(buildHealthyStatsResponse().body);

        const taskResponse = (await runTask({
          ...MOCK_TASK_INSTANCE,
          state: {
            reinstallAttempts: 0,
            driftReinstallAttempts: 0,
            // exhausted restart attempts of the transforms the reinstall replaces
            restartAttempts: { [goodTransformId]: 6, [failedTransformId]: 6 },
          },
        })) as RunResult;

        expect(reinstallEsAssetsSpy).toHaveBeenCalledTimes(1);
        expect(taskResponse?.state.restartAttempts).toEqual({});
      });

      it('should reinstall a drift while the transform restarts back off', async () => {
        esClient.transform.getTransform.mockResponse(
          buildUnitedTransformResponse({
            index: [localMetadataCurrentIndex, remoteMetadataCurrentIndex],
          })
        );

        const taskResponse = (await runTask({
          ...MOCK_TASK_INSTANCE,
          state: {
            reinstallAttempts: 0,
            driftReinstallAttempts: 0,
            restartAttempts: { [failedTransformId]: 2 },
            restartRunAt: new Date(Date.now() + 30 * 60000).toISOString(),
          },
        })) as RunResult;

        expect(esClient.transform.stopTransform).not.toHaveBeenCalled();
        expect(reinstallEsAssetsSpy).toHaveBeenCalledTimes(1);
        // the reinstall recreated the transforms, so their restarts and backoff start over
        expect(taskResponse?.state.restartAttempts).toEqual({});
        expect(taskResponse?.state.restartRunAt).toBeUndefined();
        expect(taskResponse?.runAt).toBeUndefined();
      });

      it('should drop the restart backoff once a drift reinstall recreated the transforms', async () => {
        esClient.transform.getTransform.mockResponse(
          buildUnitedTransformResponse({
            index: [localMetadataCurrentIndex, remoteMetadataCurrentIndex],
          })
        );
        esClient.transform.startTransform.mockRejectedValueOnce({});

        const taskResponse = (await runTask({
          ...MOCK_TASK_INSTANCE,
          state: {
            reinstallAttempts: 0,
            driftReinstallAttempts: 0,
            restartAttempts: { [failedTransformId]: 4 },
          },
        })) as RunResult;

        // the restart failed and would back off for 5^5 minutes, but the reinstall replaced it
        expectRestartAttempted();
        expect(reinstallEsAssetsSpy).toHaveBeenCalledTimes(1);
        expect(taskResponse?.state.restartAttempts).toEqual({});
        expect(taskResponse?.state.restartRunAt).toBeUndefined();
        expect(taskResponse?.runAt).toBeUndefined();
      });

      it('should reinstall a drift when the missing transforms reinstall attempts are exhausted', async () => {
        esClient.transform.getTransform.mockResponse(
          buildUnitedTransformResponse({
            index: [localMetadataCurrentIndex, remoteMetadataCurrentIndex],
          })
        );

        const taskResponse = (await runTask({
          ...MOCK_TASK_INSTANCE,
          state: { reinstallAttempts: 6, driftReinstallAttempts: 0, restartAttempts: {} },
        })) as RunResult;

        expect(reinstallEsAssetsSpy).toHaveBeenCalledTimes(1);
        expect(taskResponse?.state.driftReinstallAttempts).toEqual(0);
      });

      it('should reset the drift reinstall attempts once the drift is gone', async () => {
        const taskResponse = (await runTask({
          ...MOCK_TASK_INSTANCE,
          state: { reinstallAttempts: 0, driftReinstallAttempts: 6, restartAttempts: {} },
        })) as RunResult;

        expect(reinstallEsAssetsSpy).not.toHaveBeenCalled();
        expect(taskResponse?.state.driftReinstallAttempts).toEqual(0);
      });

      it('should reinstall all transforms when removed remote sources are needed again', async () => {
        esClient.transform.getTransform.mockResponse(
          buildUnitedTransformResponse({
            index: [localMetadataCurrentIndex],
            meta: {
              [TRANSFORM_REMOVED_REMOTE_SOURCE_INDICES_META_KEY]: [remoteMetadataCurrentIndex],
            },
          })
        );
        isPackageUsingRemoteOutputMock.mockResolvedValue(true);
        esClient.transform.getTransformStats.mockResponse(buildHealthyStatsResponse().body);

        await runTask();

        expect(reinstallEsAssetsSpy).toHaveBeenCalledWith(packageInfo, transformPaths);
        expect(esClient.transform.stopTransform).not.toHaveBeenCalled();
        expect(loggingSystemMock.collect(mockEndpointAppContext.logFactory).info).toContainEqual([
          expect.stringContaining('does not read remote clusters but an Elastic Defend policy'),
        ]);
      });

      it('should reinstall without any endpoint package policy', async () => {
        jest
          .spyOn(
            mockEndpointAppContext.service.getEndpointMetadataService(),
            'getAllEndpointPackagePolicies'
          )
          .mockResolvedValue([]);
        esClient.transform.getTransform.mockResponse(
          buildUnitedTransformResponse({
            index: [localMetadataCurrentIndex, remoteMetadataCurrentIndex],
          })
        );

        await runTask();

        expect(reinstallEsAssetsSpy).toHaveBeenCalledTimes(1);
      });

      it('should not reinstall a local only source without removed remote sources', async () => {
        isPackageUsingRemoteOutputMock.mockResolvedValue(true);

        await runTask();

        expect(reinstallEsAssetsSpy).not.toHaveBeenCalled();
        expect(isPackageUsingRemoteOutputMock).not.toHaveBeenCalled();
        expectRestartAttempted();
      });

      it('should not reinstall a local only source when an empty list of sources was removed', async () => {
        esClient.transform.getTransform.mockResponse(
          buildUnitedTransformResponse({
            index: [localMetadataCurrentIndex],
            meta: { [TRANSFORM_REMOVED_REMOTE_SOURCE_INDICES_META_KEY]: [] },
          })
        );
        isPackageUsingRemoteOutputMock.mockResolvedValue(true);

        await runTask();

        expect(reinstallEsAssetsSpy).not.toHaveBeenCalled();
      });

      it('should not reinstall a remote source when a policy uses a remote Elasticsearch output', async () => {
        esClient.transform.getTransform.mockResponse(
          buildUnitedTransformResponse({
            index: [localMetadataCurrentIndex, remoteMetadataCurrentIndex],
          })
        );
        isPackageUsingRemoteOutputMock.mockResolvedValue(true);

        await runTask();

        expect(reinstallEsAssetsSpy).not.toHaveBeenCalled();
        expectRestartAttempted();
      });

      it('should not reinstall a remote source no policy needs when no remote cluster is configured', async () => {
        esClient.transform.getTransform.mockResponse(
          buildUnitedTransformResponse({
            index: [localMetadataCurrentIndex, remoteMetadataCurrentIndex],
          })
        );
        (esClient.cluster.remoteInfo as unknown as jest.Mock).mockResolvedValue({});

        const taskResponse = (await runTask({
          ...MOCK_TASK_INSTANCE,
          state: { reinstallAttempts: 0, driftReinstallAttempts: 6, restartAttempts: {} },
        })) as RunResult;

        expect(reinstallEsAssetsSpy).not.toHaveBeenCalled();
        // not a drift, so the drift count starts over
        expect(taskResponse?.state.driftReinstallAttempts).toEqual(0);
        expectRestartAttempted();
      });

      it('should log an error and run the health checks when the remote clusters check fails', async () => {
        esClient.transform.getTransform.mockResponse(
          buildUnitedTransformResponse({
            index: [localMetadataCurrentIndex, remoteMetadataCurrentIndex],
          })
        );
        (esClient.cluster.remoteInfo as unknown as jest.Mock).mockRejectedValue(
          new Error('remote info failed')
        );

        await runTask();

        expect(reinstallEsAssetsSpy).not.toHaveBeenCalled();
        expect(loggingSystemMock.collect(mockEndpointAppContext.logFactory).error).toContainEqual([
          expect.stringContaining('remote info failed'),
        ]);
        expectRestartAttempted();
      });

      it('should not reinstall a local only source when no policy uses a remote Elasticsearch output', async () => {
        esClient.transform.getTransform.mockResponse(
          buildUnitedTransformResponse({
            index: [localMetadataCurrentIndex],
            meta: {
              [TRANSFORM_REMOVED_REMOTE_SOURCE_INDICES_META_KEY]: [remoteMetadataCurrentIndex],
            },
          })
        );

        await runTask();

        expect(reinstallEsAssetsSpy).not.toHaveBeenCalled();
      });

      it('should not reinstall on serverless', async () => {
        jest.mocked(mockEndpointAppContext.service.isServerless).mockReturnValue(true);
        esClient.transform.getTransform.mockResponse(
          buildUnitedTransformResponse({
            index: [localMetadataCurrentIndex, remoteMetadataCurrentIndex],
          })
        );
        isPackageUsingRemoteOutputMock.mockResolvedValue(true);

        await runTask();

        expect(esClient.transform.getTransform).not.toHaveBeenCalled();
        expect(reinstallEsAssetsSpy).not.toHaveBeenCalled();
        expectRestartAttempted();
      });

      it('should skip the source check when the installation has no united transform', async () => {
        getInstallationSpy.mockResolvedValue({
          installed_es: [{ id: goodTransformId, type: ElasticsearchAssetType.transform }],
          version: PACKAGE_VERSION,
        } as Installation);

        await runTask();

        expect(esClient.transform.getTransform).not.toHaveBeenCalled();
        expect(reinstallEsAssetsSpy).not.toHaveBeenCalled();
      });

      it('should not reinstall nor log an error when the united transform is not found', async () => {
        esClient.transform.getTransform.mockRejectedValue(
          new errors.ResponseError({ statusCode: 404, body: {} } as DiagnosticResult)
        );

        await runTask();

        expect(reinstallEsAssetsSpy).not.toHaveBeenCalled();
        expect(loggingSystemMock.collect(mockEndpointAppContext.logFactory).error).toEqual([]);
        expectRestartAttempted();
      });

      it('should keep exhausted drift reinstall attempts when the source cannot be checked', async () => {
        esClient.transform.getTransform.mockRejectedValue(
          new errors.ResponseError({ statusCode: 500, body: {} } as DiagnosticResult)
        );

        const taskResponse = (await runTask({
          ...MOCK_TASK_INSTANCE,
          state: { reinstallAttempts: 0, driftReinstallAttempts: 6, restartAttempts: {} },
        })) as RunResult;

        expect(reinstallEsAssetsSpy).not.toHaveBeenCalled();
        expect(taskResponse?.state.driftReinstallAttempts).toEqual(6);
      });

      it('should not reinstall a drift and keep the state when the transform stats cannot be fetched', async () => {
        esClient.transform.getTransform.mockResponse(
          buildUnitedTransformResponse({
            index: [localMetadataCurrentIndex, remoteMetadataCurrentIndex],
          })
        );
        esClient.transform.getTransformStats.mockRejectedValue(new Error('stats unavailable'));
        const state = {
          reinstallAttempts: 1,
          driftReinstallAttempts: 2,
          driftReinstallRunAt: new Date(0).toISOString(),
          restartAttempts: { [failedTransformId]: 1 },
        };

        const taskResponse = (await runTask({ ...MOCK_TASK_INSTANCE, state })) as RunResult;

        expect(reinstallEsAssetsSpy).not.toHaveBeenCalled();
        expect(taskResponse).toEqual({ state });
      });

      it('should reset exhausted drift attempts when the drift is gone, even if the transform stats cannot be fetched', async () => {
        esClient.transform.getTransformStats.mockRejectedValue(new Error('stats unavailable'));

        let taskResponse = (await runTask({
          ...MOCK_TASK_INSTANCE,
          state: {
            reinstallAttempts: 1,
            driftReinstallAttempts: 6,
            driftReinstallRunAt: new Date(Date.now() + 60 * 60000).toISOString(),
            restartAttempts: { [failedTransformId]: 1 },
          },
        })) as RunResult;

        expect(taskResponse).toEqual({
          state: {
            reinstallAttempts: 1,
            driftReinstallAttempts: 0,
            restartAttempts: { [failedTransformId]: 1 },
          },
        });

        // a new drift then gets a fresh set of attempts
        esClient.transform.getTransformStats.mockResponse(buildHealthyStatsResponse().body);
        esClient.transform.getTransform.mockResponse(
          buildUnitedTransformResponse({
            index: [localMetadataCurrentIndex, remoteMetadataCurrentIndex],
          })
        );
        taskResponse = (await runTask({
          ...MOCK_TASK_INSTANCE,
          state: afterBackoff(taskResponse.state),
        })) as RunResult;

        expect(reinstallEsAssetsSpy).toHaveBeenCalledTimes(1);
        expect(taskResponse?.state.driftReinstallAttempts).toEqual(0);
      });

      it('should clear a pending reinstall once the drift is gone', async () => {
        const taskResponse = (await runTask({
          ...MOCK_TASK_INSTANCE,
          state: {
            reinstallAttempts: 0,
            driftReinstallAttempts: 2,
            driftReinstallRunAt: new Date(Date.now() + 60 * 60000).toISOString(),
            restartAttempts: {},
          },
        })) as RunResult;

        expect(taskResponse?.state.driftReinstallAttempts).toEqual(0);
        expect(taskResponse?.state.driftReinstallRunAt).toBeUndefined();
      });

      it('should keep a pending reinstall when the source cannot be checked', async () => {
        esClient.transform.getTransform.mockRejectedValue(
          new errors.ResponseError({ statusCode: 500, body: {} } as DiagnosticResult)
        );
        const driftReinstallRunAt = new Date(Date.now() + 60 * 60000).toISOString();

        const taskResponse = (await runTask({
          ...MOCK_TASK_INSTANCE,
          state: {
            reinstallAttempts: 0,
            driftReinstallAttempts: 2,
            driftReinstallRunAt,
            restartAttempts: {},
          },
        })) as RunResult;

        expect(taskResponse?.state.driftReinstallAttempts).toEqual(2);
        expect(taskResponse?.state.driftReinstallRunAt).toEqual(driftReinstallRunAt);
      });

      it('should not schedule the next run in the past when a passed reinstall time cannot be acted on', async () => {
        esClient.transform.getTransformStats.mockResponse(buildHealthyStatsResponse().body);
        esClient.transform.getTransform.mockRejectedValue(
          new errors.ResponseError({ statusCode: 500, body: {} } as DiagnosticResult)
        );
        const driftReinstallRunAt = new Date(0).toISOString();

        const taskResponse = (await runTask({
          ...MOCK_TASK_INSTANCE,
          state: {
            reinstallAttempts: 0,
            driftReinstallAttempts: 2,
            driftReinstallRunAt,
            restartAttempts: {},
          },
        })) as RunResult;

        expect(reinstallEsAssetsSpy).not.toHaveBeenCalled();
        expect(taskResponse?.state.driftReinstallRunAt).toEqual(driftReinstallRunAt);
        expect(taskResponse?.runAt).toBeUndefined();
      });

      it('should log an error and run the health checks when the united transform cannot be fetched', async () => {
        esClient.transform.getTransform.mockRejectedValue(
          new errors.ResponseError({ statusCode: 500, body: {} } as DiagnosticResult)
        );

        await runTask();

        expect(reinstallEsAssetsSpy).not.toHaveBeenCalled();
        expect(loggingSystemMock.collect(mockEndpointAppContext.logFactory).error).toContainEqual([
          expect.stringContaining(`failed to check the source of transform [${failedTransformId}]`),
        ]);
        expectRestartAttempted();
      });

      it('should log an error and run the health checks when the output check fails', async () => {
        esClient.transform.getTransform.mockResponse(
          buildUnitedTransformResponse({
            index: [localMetadataCurrentIndex, remoteMetadataCurrentIndex],
          })
        );
        isPackageUsingRemoteOutputMock.mockRejectedValue(new Error('outputs unavailable'));

        await runTask();

        expect(reinstallEsAssetsSpy).not.toHaveBeenCalled();
        expect(loggingSystemMock.collect(mockEndpointAppContext.logFactory).error).toContainEqual([
          expect.stringContaining('outputs unavailable'),
        ]);
        expectRestartAttempted();
      });

      describe('when the reinstall fails', () => {
        beforeEach(() => {
          esClient.transform.getTransform.mockResponse(
            buildUnitedTransformResponse({
              index: [localMetadataCurrentIndex, remoteMetadataCurrentIndex],
            })
          );
          reinstallEsAssetsSpy.mockRejectedValue(new Error('reinstall failed'));
        });

        const expectRunAtAround = (runAt: unknown, expected: number) => {
          const time =
            runAt instanceof Date || typeof runAt === 'string' ? new Date(runAt).getTime() : NaN;
          expect(time).toBeGreaterThanOrEqual(expected);
          // we don't have the exact timestamp it uses so give a buffer
          expect(time).toBeLessThanOrEqual(expected + 1000);
        };

        it('should track attempts and back off', async () => {
          esClient.transform.getTransformStats.mockResponse(buildHealthyStatsResponse().body);
          let taskStartedAt = Date.now();
          let taskResponse = (await runTask()) as RunResult;

          expect(reinstallEsAssetsSpy).toHaveBeenCalledTimes(1);
          expect(taskResponse?.state.driftReinstallAttempts).toEqual(1);
          let expectedRunAt = taskStartedAt + BASE_NEXT_ATTEMPT_DELAY * 60000;
          expectRunAtAround(taskResponse?.state.driftReinstallRunAt, expectedRunAt);
          // the 5 minute backoff is earlier than the regular interval, so the next run moves forward
          expectRunAtAround(taskResponse?.runAt, expectedRunAt);
          expect(esClient.transform.stopTransform).not.toHaveBeenCalled();

          // the backoff has passed
          const passedState = {
            ...taskResponse.state,
            driftReinstallRunAt: new Date(0).toISOString(),
          };
          taskStartedAt = Date.now();
          taskResponse = (await runTask({
            ...MOCK_TASK_INSTANCE,
            state: passedState,
          })) as RunResult;

          expect(reinstallEsAssetsSpy).toHaveBeenCalledTimes(2);
          expect(taskResponse?.state.driftReinstallAttempts).toEqual(2);
          expectedRunAt = taskStartedAt + BASE_NEXT_ATTEMPT_DELAY ** 2 * 60000;
          expectRunAtAround(taskResponse?.state.driftReinstallRunAt, expectedRunAt);
          expectRunAtAround(taskResponse?.runAt, expectedRunAt);
        });

        it('should restart failed transforms and keep their restart attempts in the same run', async () => {
          const taskResponse = (await runTask({
            ...MOCK_TASK_INSTANCE,
            state: {
              reinstallAttempts: 0,
              driftReinstallAttempts: 0,
              restartAttempts: { [goodTransformId]: 3, [failedTransformId]: 2 },
            },
          })) as RunResult;

          expect(reinstallEsAssetsSpy).toHaveBeenCalledTimes(1);
          expect(taskResponse?.state.driftReinstallAttempts).toEqual(1);
          expectRestartAttempted();
          expect(taskResponse?.state.restartAttempts).toEqual({
            // a healthy transform keeps its count, the restarted one starts over
            [goodTransformId]: 3,
            [failedTransformId]: 0,
          });
        });

        it('should restart failed transforms when the reinstall cannot even fetch the package', async () => {
          (
            mockEndpointAppContext.service.getInternalFleetServices()
              .packages as jest.Mocked<PackageClient>
          ).getPackage.mockRejectedValue(new Error('registry unavailable'));

          const taskResponse = (await runTask({
            ...MOCK_TASK_INSTANCE,
            state: {
              reinstallAttempts: 0,
              driftReinstallAttempts: 0,
              restartAttempts: { [goodTransformId]: 4 },
            },
          })) as RunResult;

          expect(taskResponse?.state.driftReinstallAttempts).toEqual(1);
          expectRestartAttempted();
          expect(taskResponse?.state.restartAttempts).toEqual({
            [goodTransformId]: 4,
            [failedTransformId]: 0,
          });
        });

        it('should not reinstall before the backoff has passed and retry after it', async () => {
          const getPackageSpy = jest.mocked(
            mockEndpointAppContext.service.getInternalFleetServices().packages.getPackage
          );
          esClient.transform.getTransformStats.mockResponse(buildHealthyStatsResponse().body);
          const pendingRunAt = new Date(Date.now() + 60 * 60000).toISOString();

          let taskResponse = (await runTask({
            ...MOCK_TASK_INSTANCE,
            state: {
              reinstallAttempts: 0,
              driftReinstallAttempts: 2,
              driftReinstallRunAt: pendingRunAt,
              restartAttempts: {},
            },
          })) as RunResult;

          expect(getPackageSpy).not.toHaveBeenCalled();
          expect(reinstallEsAssetsSpy).not.toHaveBeenCalled();
          expect(taskResponse?.state.driftReinstallAttempts).toEqual(2);
          expect(taskResponse?.state.driftReinstallRunAt).toEqual(pendingRunAt);
          // the pending reinstall is earlier than the regular interval
          expect(taskResponse?.runAt).toEqual(new Date(pendingRunAt));

          const taskStartedAt = Date.now();
          taskResponse = (await runTask({
            ...MOCK_TASK_INSTANCE,
            state: {
              ...taskResponse.state,
              driftReinstallRunAt: new Date(taskStartedAt - 1000).toISOString(),
            },
          })) as RunResult;

          expect(getPackageSpy).toHaveBeenCalledTimes(1);
          expect(reinstallEsAssetsSpy).toHaveBeenCalledTimes(1);
          expect(taskResponse?.state.driftReinstallAttempts).toEqual(3);
          expectRunAtAround(
            taskResponse?.state.driftReinstallRunAt,
            taskStartedAt + BASE_NEXT_ATTEMPT_DELAY ** 3 * 60000
          );
        });

        it('should not delay the regular interval with a backoff longer than it', async () => {
          esClient.transform.getTransformStats.mockResponse(buildHealthyStatsResponse().body);
          const taskStartedAt = Date.now();

          const taskResponse = (await runTask({
            ...MOCK_TASK_INSTANCE,
            state: { reinstallAttempts: 0, driftReinstallAttempts: 3, restartAttempts: {} },
          })) as RunResult;

          expect(reinstallEsAssetsSpy).toHaveBeenCalledTimes(1);
          expect(taskResponse?.state.driftReinstallAttempts).toEqual(4);
          expectRunAtAround(
            taskResponse?.state.driftReinstallRunAt,
            taskStartedAt + BASE_NEXT_ATTEMPT_DELAY ** 4 * 60000
          );
          expect(taskResponse?.runAt).toBeUndefined();
        });

        it('should keep a restart backoff earlier than a pending reinstall', async () => {
          esClient.transform.stopTransform.mockRejectedValueOnce({});
          const taskStartedAt = Date.now();

          const taskResponse = (await runTask({
            ...MOCK_TASK_INSTANCE,
            state: { reinstallAttempts: 0, driftReinstallAttempts: 2, restartAttempts: {} },
          })) as RunResult;

          expect(taskResponse?.state.driftReinstallAttempts).toEqual(3);
          expect(taskResponse?.state.restartAttempts).toEqual(
            expect.objectContaining({ [failedTransformId]: 1 })
          );
          // the 5 minute restart backoff wins over the 125 minute drift backoff
          expectRunAtAround(taskResponse?.runAt, taskStartedAt + BASE_NEXT_ATTEMPT_DELAY * 60000);
        });

        it('should stop reinstalling once the attempts are exhausted and run the health checks', async () => {
          const exhaustedState = {
            reinstallAttempts: 6,
            driftReinstallAttempts: 6,
            restartAttempts: {},
          };

          let taskResponse = (await runTask({
            ...MOCK_TASK_INSTANCE,
            state: exhaustedState,
          })) as RunResult;

          expect(reinstallEsAssetsSpy).not.toHaveBeenCalled();
          expectRestartAttempted();
          // the drift count is kept, so the drift is not retried on the next run either
          expect(taskResponse?.state.driftReinstallAttempts).toEqual(6);
          // every transform is present, so a later missing transform gets a fresh set of attempts
          expect(taskResponse?.state.reinstallAttempts).toEqual(0);
          expect(loggingSystemMock.collect(mockEndpointAppContext.logFactory).warn).toContainEqual([
            expect.stringContaining('stopping auto reinstall attempts'),
          ]);

          taskResponse = (await runTask({
            ...MOCK_TASK_INSTANCE,
            state: afterBackoff(taskResponse.state),
          })) as RunResult;

          expect(reinstallEsAssetsSpy).not.toHaveBeenCalled();
          expect(taskResponse?.state.driftReinstallAttempts).toEqual(6);
        });
      });
    });
  });
});
