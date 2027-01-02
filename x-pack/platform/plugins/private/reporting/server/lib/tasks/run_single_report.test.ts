/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Transform } from 'stream';
import type { estypes } from '@elastic/elasticsearch';
import { omit } from 'lodash';
import { Report, SavedReport } from '../store';
import { coreMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { CancellationToken } from '@kbn/reporting-common';
import {
  ExportTypeUnavailableError,
  JOB_STATUS,
  KibanaShuttingDownError,
  QueueTimeoutError,
  RenderFailedError,
  RenderRequestRejectedError,
  RenderServiceSaturatedError,
  RenderServiceUnavailableError,
} from '@kbn/reporting-common';
import type { ReportDocument, ReportSource, TaskRunResult } from '@kbn/reporting-common/types';
import { createMockConfigSchema } from '@kbn/reporting-mocks-server';
import {
  cryptoFactory,
  ScheduleType,
  type ExportType,
  type ReportingConfigType,
} from '@kbn/reporting-server';
import { errors } from '@kbn/screenshotting-plugin/common';
import { createMockScreenshottingStart } from '@kbn/screenshotting-plugin/server/mock';
import type { RunContext } from '@kbn/task-manager-plugin/server';
import { TaskErrorSource } from '@kbn/task-manager-plugin/server';
import { getErrorSource, isUnrecoverableError } from '@kbn/task-manager-plugin/server/task_running';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';

import { RunSingleReportTask, REPORTING_EXECUTE_TYPE } from '.';
import type { ReportingCore } from '../..';
import { createMockReportingCore } from '../../test_helpers';
import type { FakeRawRequest, KibanaRequest } from '@kbn/core/server';
import { EventTracker } from '../../usage';
import { eventTrackerMock } from '../../usage/event_tracker.mock';
import type { ReportingStore } from '../store';

interface StreamMock {
  getSeqNo: () => number;
  getPrimaryTerm: () => number;
  write: (data: string) => void;
  fail: () => void;
  end: () => void;
  destroy: jest.Mock;
  transform: Transform;
  on: (event: string, listener: (...args: unknown[]) => void) => StreamMock;
  once: (event: string, listener: (...args: unknown[]) => void) => StreamMock;
  removeListener: (event: string, listener: (...args: unknown[]) => void) => StreamMock;
}

const coreSetupMock = coreMock.createSetup();

const encryptHeaders = async (encryptionKey: string, headers: Record<string, string>) => {
  const crypto = cryptoFactory(encryptionKey);
  return await crypto.encrypt(headers);
};

const headers = {
  host: '10.47.192.8:18187',
  'user-agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
  'content-length': '561',
  accept: '*/*',
  'accept-encoding': 'gzip, deflate, br, zstd',
  'accept-language': 'en-US,en;q=0.9',
  'content-type': 'application/json',
  cookie:
    'sid=Fe26.2**97c9c6d402fe714880e577f9631504ea8d053057cf50e64f5015b790e761dede*9UD4CPVSnKPG0SJvRh5eQQ*V0kPrRFbhY8xa2rEsOHMryMlkBEEZ11o6IjK5-yeP1zU1OEuemFQlLQ6bXd9-yL1hTq6GgLrQ7Yj6VBdTJb3eYE7FiE-yMDpkmkfw2UrXxo4bWae4oKP3nBg4X1R4IoCGMNv61bAFf5-LS_3ABWK683spsCcm7rS61FwwZQ-e_jHam8YUOKBAc2sC8agXNs_OAVaxVzXrlgelfst3IkXSKeGyU44WXdgW2NPZbfat9YEDFNl_KPYxAZUOzm5lAcv**1a34a8806218f53f73827d7c4726141a0fdb229326811072a04eda5c24218a37*o-ooltTA0WPrpS8oswgMAvezEg9vWq4M5FPKUg9EhL8',
  dnt: '1',
  'kbn-build-number': '85199',
  'kbn-version': '9.1.0-SNAPSHOT',
  origin: 'https://kibana-pr-216558.kb.us-west2.gcp.elastic-cloud.com',
  priority: 'u=1, i',
  referer: 'https://kibana-pr-216558.kb.us-west2.gcp.elastic-cloud.com/app/discover',
  'sec-ch-ua': '"Chromium";v="134", "Not:A-Brand";v="24", "Google Chrome";v="134"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"macOS"',
  'sec-fetch-dest': 'empty',
  'sec-fetch-mode': 'cors',
  'sec-fetch-site': 'same-origin',
  'x-cloud-request-id': 'VlZunCr1RI-NEe1s6dq0qg',
  'x-elastic-internal-origin': 'Kibana',
  'x-elastic-project-id': 'ea761662217ed1bdab44a8fa8fcae93c',
  'x-forwarded-for': '71.244.144.116',
  'x-forwarded-host': 'kibana-pr-216558.kb.us-west2.gcp.elastic-cloud.com',
  'x-forwarded-proto': 'https',
  'x-found-kibana-cluster': '14363a5a2de54e868c616a4d5f558173',
  'x-kbn-context':
    '%7B%22type%22%3A%22application%22%2C%22name%22%3A%22discover%22%2C%22url%22%3A%22%2Fapp%2Fdiscover%22%2C%22page%22%3A%22app%22%2C%22id%22%3A%22new%22%7D',
  authorization: 'Basic ZWxhc3RpYzpTaUtXTlFWekhpRUoybmZ6SkpGMDlLT3c=',
};

function createStreamMock({
  seqNo = 10,
  primaryTerm = 20,
}: Partial<Record<'seqNo' | 'primaryTerm', number>> = {}): StreamMock {
  const transform: Transform = new Transform({});
  const mock = {
    getSeqNo: () => seqNo,
    getPrimaryTerm: () => primaryTerm,
    write: (data: string) => {
      transform.push(`${data}\n`);
    },
    fail: () => {
      transform.emit('error', new Error('Stream failed'));
      transform.end();
    },
    transform,
    end: () => {
      transform.end();
    },
    destroy: jest.fn(),
    on: (event: string, listener: (...args: unknown[]) => void) => {
      transform.on(event, listener);
      return mock;
    },
    once: (event: string, listener: (...args: unknown[]) => void) => {
      transform.once(event, listener);
      return mock;
    },
    removeListener: (event: string, listener: (...args: unknown[]) => void) => {
      transform.removeListener(event, listener);
      return mock;
    },
  };
  return mock as StreamMock;
}

let mockStream = createStreamMock();
const mockGetContentStream = jest.fn();
const mockEventTracker = eventTrackerMock.create();

jest.mock('../content_stream', () => ({
  getContentStream: (...args: unknown[]) => mockGetContentStream(...args),
  finishedWithNoPendingCallbacks: () => Promise.resolve(),
}));

const logger = loggingSystemMock.createLogger();
const fakeRawRequest: FakeRawRequest = {
  headers: {
    authorization: `ApiKey skdjtq4u543yt3rhewrh`,
  },
};

describe('Run Single Report Task', () => {
  let mockReporting: ReportingCore;
  let configType: ReportingConfigType;
  beforeEach(async () => {
    jest.clearAllMocks();
    mockGetContentStream.mockImplementation(() => mockStream);
    configType = createMockConfigSchema();
    mockReporting = await createMockReportingCore(configType);
  });

  it('Instance setup', () => {
    const task = new RunSingleReportTask({ reporting: mockReporting, config: configType, logger });
    expect(task.getStatus()).toBe('uninitialized');
    expect(task.getTaskDefinition()).toMatchInlineSnapshot(`
      Object {
        "createTaskRunner": [Function],
        "maxAttempts": ${configType.capture.maxAttempts + 1},
        "maxConcurrency": 1,
        "timeout": "120s",
        "title": "Reporting: execute job",
        "type": "report:execute",
      }
    `);
  });

  it('Instance start', () => {
    const mockTaskManager = taskManagerMock.createStart();
    const task = new RunSingleReportTask({ reporting: mockReporting, config: configType, logger });
    expect(task.init(mockTaskManager));
    expect(task.getStatus()).toBe('initialized');
  });

  it('create task runner', async () => {
    logger.info = jest.fn();
    logger.error = jest.fn();

    const task = new RunSingleReportTask({ reporting: mockReporting, config: configType, logger });
    const taskDef = task.getTaskDefinition();
    const taskRunner = taskDef.createTaskRunner({
      taskInstance: {
        id: 'random-task-id',
        params: { index: 'cool-reporting-index', id: 'cool-reporting-id' },
      },
    } as unknown as RunContext);
    expect(taskRunner).toHaveProperty('run');
    expect(taskRunner).toHaveProperty('cancel');
  });

  it('Max Concurrency is 0 if pollEnabled is false', () => {
    const queueConfig = {
      queue: { pollEnabled: false, timeout: 55000 },
    } as unknown as ReportingConfigType['queue'];

    const task = new RunSingleReportTask({
      reporting: mockReporting,
      config: { ...configType, ...queueConfig },
      logger,
    });
    expect(task.getStatus()).toBe('uninitialized');
    expect(task.getTaskDefinition()).toMatchInlineSnapshot(`
      Object {
        "createTaskRunner": [Function],
        "maxAttempts": 2,
        "maxConcurrency": 0,
        "timeout": "55s",
        "title": "Reporting: execute job",
        "type": "report:execute",
      }
    `);
  });

  it('schedules task with request if health indicates security and api keys are enabled', async () => {
    jest.spyOn(mockReporting, 'getHealthInfo').mockResolvedValueOnce({
      isSufficientlySecure: true,
      hasPermanentEncryptionKey: true,
      areNotificationsEnabled: true,
    });
    const task = new RunSingleReportTask({ reporting: mockReporting, config: configType, logger });
    const mockTaskManager = taskManagerMock.createStart();
    await task.init(mockTaskManager);

    await task.scheduleTask(
      fakeRawRequest as unknown as KibanaRequest,
      {
        _id: 'test',
        jobtype: 'test1',
        status: 'pending',
      } as never
    );

    expect(mockTaskManager.schedule).toHaveBeenCalledWith(
      {
        taskType: REPORTING_EXECUTE_TYPE,
        state: {},
        params: {
          _id: 'test',
          jobtype: 'test1',
          status: 'pending',
          useInternalUser: false,
        },
      },
      { request: fakeRawRequest }
    );
  });

  it('schedules task without request if health indicates security is disabled', async () => {
    jest.spyOn(mockReporting, 'getHealthInfo').mockResolvedValueOnce({
      isSufficientlySecure: false,
      hasPermanentEncryptionKey: true,
      areNotificationsEnabled: false,
    });
    const task = new RunSingleReportTask({ reporting: mockReporting, config: configType, logger });
    const mockTaskManager = taskManagerMock.createStart();
    await task.init(mockTaskManager);

    await task.scheduleTask(
      fakeRawRequest as unknown as KibanaRequest,
      {
        _id: 'test',
        jobtype: 'test1',
        status: 'pending',
      } as never
    );

    expect(mockTaskManager.schedule).toHaveBeenCalledWith({
      taskType: REPORTING_EXECUTE_TYPE,
      state: {},
      params: {
        _id: 'test',
        jobtype: 'test1',
        status: 'pending',
        useInternalUser: false,
      },
    });
  });

  it('schedules task without request if health indicates no permanent encryption key', async () => {
    jest.spyOn(mockReporting, 'getHealthInfo').mockResolvedValueOnce({
      isSufficientlySecure: true,
      hasPermanentEncryptionKey: false,
      areNotificationsEnabled: true,
    });
    const task = new RunSingleReportTask({ reporting: mockReporting, config: configType, logger });
    const mockTaskManager = taskManagerMock.createStart();
    await task.init(mockTaskManager);

    await task.scheduleTask(
      fakeRawRequest as unknown as KibanaRequest,
      {
        _id: 'test',
        jobtype: 'test1',
        status: 'pending',
      } as never
    );

    expect(mockTaskManager.schedule).toHaveBeenCalledWith({
      taskType: REPORTING_EXECUTE_TYPE,
      state: {},
      params: {
        _id: 'test',
        jobtype: 'test1',
        status: 'pending',
        useInternalUser: false,
      },
    });
  });

  it('uses authorization headers from task manager fake request if defined', async () => {
    const notifyUsage = jest.fn();
    const runTaskFn = jest.fn().mockResolvedValue({ content_type: 'application/pdf' });
    mockReporting.getExportTypesRegistry().register({
      id: 'test1',
      name: 'Test1',
      setup: jest.fn(),
      start: jest.fn(),
      createJob: () => new Promise(() => {}),
      runTask: runTaskFn,
      shouldNotifyUsage: () => true,
      getFeatureUsageName: () => 'Reporting: test1 single export',
      notifyUsage,
      jobContentEncoding: 'base64',
      jobType: 'test1',
      validLicenses: [],
    } as unknown as ExportType);
    const task = new RunSingleReportTask({ reporting: mockReporting, config: configType, logger });
    jest
      // @ts-expect-error TS compilation fails: this overrides a private method of the RunSingleReportTask instance
      .spyOn(task, 'claimJob')
      .mockResolvedValueOnce({ _id: 'test', jobtype: 'test1', status: 'pending' } as never);
    jest
      // @ts-expect-error TS compilation fails: this overrides a private method of the RunSingleReportTask instance
      .spyOn(task, 'completeJob')
      .mockResolvedValueOnce({ _id: 'test', jobtype: 'test1', status: 'pending' } as never);
    const mockTaskManager = taskManagerMock.createStart();
    await task.init(mockTaskManager);

    const taskDef = task.getTaskDefinition();
    const taskRunner = taskDef.createTaskRunner({
      taskInstance: {
        id: 'random-task-id',
        params: { index: 'cool-reporting-index', id: 'test1', jobtype: 'test1', payload: {} },
      },
      fakeRequest: fakeRawRequest,
    } as unknown as RunContext);

    await taskRunner.run();

    expect(notifyUsage).toHaveBeenCalledWith('single');
    expect(runTaskFn.mock.calls[0][0].request.headers).toEqual({
      authorization: 'ApiKey skdjtq4u543yt3rhewrh',
    });
  });

  it('uses decrypted headers from report doc if defined and no fake request from task manager', async () => {
    const encryptedHeaders = await encryptHeaders(
      'cool-encryption-key-where-did-you-find-it',
      headers
    );
    const notifyUsage = jest.fn();
    const runTaskFn = jest.fn().mockResolvedValue({ content_type: 'application/pdf' });
    mockReporting.getExportTypesRegistry().register({
      id: 'test2',
      name: 'Test2',
      setup: jest.fn(),
      start: jest.fn(),
      createJob: () => new Promise(() => {}),
      runTask: runTaskFn,
      shouldNotifyUsage: () => true,
      getFeatureUsageName: () => 'Reporting: test2 single export',
      notifyUsage,
      jobContentEncoding: 'base64',
      jobType: 'test2',
      validLicenses: [],
    } as unknown as ExportType);
    const task = new RunSingleReportTask({ reporting: mockReporting, config: configType, logger });
    jest
      // @ts-expect-error TS compilation fails: this overrides a private method of the RunSingleReportTask instance
      .spyOn(task, 'claimJob')
      .mockResolvedValueOnce({ _id: 'test', jobtype: 'test2', status: 'pending' } as never);
    jest
      // @ts-expect-error TS compilation fails: this overrides a private method of the RunSingleReportTask instance
      .spyOn(task, 'completeJob')
      .mockResolvedValueOnce({ _id: 'test', jobtype: 'test2', status: 'pending' } as never);
    const mockTaskManager = taskManagerMock.createStart();
    await task.init(mockTaskManager);

    const taskDef = task.getTaskDefinition();
    const taskRunner = taskDef.createTaskRunner({
      taskInstance: {
        id: 'random-task-id',
        params: {
          index: 'cool-reporting-index',
          id: 'test2',
          jobtype: 'test2',
          payload: { headers: encryptedHeaders },
        },
      },
    } as unknown as RunContext);

    await taskRunner.run();

    expect(notifyUsage).toHaveBeenCalledWith('single');
    expect(runTaskFn.mock.calls[0][0].request.headers).toEqual(headers);
  });

  it('uses api key authorization with merged decryted headers when both are available', async () => {
    const encryptedHeaders = await encryptHeaders(
      'cool-encryption-key-where-did-you-find-it',
      headers
    );
    const notifyUsage = jest.fn();
    const runTaskFn = jest.fn().mockResolvedValue({ content_type: 'application/pdf' });
    mockReporting.getExportTypesRegistry().register({
      id: 'test3',
      name: 'Test3',
      setup: jest.fn(),
      start: jest.fn(),
      createJob: () => new Promise(() => {}),
      runTask: runTaskFn,
      shouldNotifyUsage: () => true,
      getFeatureUsageName: () => 'Reporting: test3 single export',
      notifyUsage,
      jobContentEncoding: 'base64',
      jobType: 'test3',
      validLicenses: [],
    } as unknown as ExportType);
    const task = new RunSingleReportTask({ reporting: mockReporting, config: configType, logger });
    jest
      // @ts-expect-error TS compilation fails: this overrides a private method of the RunSingleReportTask instance
      .spyOn(task, 'claimJob')
      .mockResolvedValueOnce({ _id: 'test', jobtype: 'test3', status: 'pending' } as never);
    jest
      // @ts-expect-error TS compilation fails: this overrides a private method of the RunSingleReportTask instance
      .spyOn(task, 'completeJob')
      .mockResolvedValueOnce({ _id: 'test', jobtype: 'test3', status: 'pending' } as never);
    const mockTaskManager = taskManagerMock.createStart();
    await task.init(mockTaskManager);

    const taskDef = task.getTaskDefinition();
    const taskRunner = taskDef.createTaskRunner({
      taskInstance: {
        id: 'random-task-id',
        params: {
          index: 'cool-reporting-index',
          id: 'test3',
          jobtype: 'test3',
          payload: { headers: encryptedHeaders },
        },
      },
      fakeRequest: fakeRawRequest,
    } as unknown as RunContext);

    await taskRunner.run();

    expect(notifyUsage).toHaveBeenCalledWith('single');
    expect(runTaskFn.mock.calls[0][0].request.headers).toEqual({
      ...omit(headers, ['authorization', 'cookie']),
      authorization: 'ApiKey skdjtq4u543yt3rhewrh',
    });
  });

  it('sends telemetry event when job is claimed', async () => {
    const runTaskFn = jest.fn().mockResolvedValue({ content_type: 'application/pdf' });
    mockReporting.getExportTypesRegistry().register({
      id: 'test1',
      name: 'Test1',
      setup: jest.fn(),
      start: jest.fn(),
      createJob: () => new Promise(() => {}),
      runTask: runTaskFn,
      shouldNotifyUsage: () => true,
      getFeatureUsageName: () => 'Reporting: test1 single export',
      notifyUsage: jest.fn(),
      jobContentEncoding: 'base64',
      jobType: 'test1',
      validLicenses: [],
    } as unknown as ExportType);
    mockReporting.getStore = () =>
      Promise.resolve({
        findReportFromTask: jest.fn().mockImplementation(
          (report) =>
            new Report({
              ...report,
              _id: 'test',
              _index: '.reporting-foo-index-234',
              _seq_no: 1,
              _primary_term: 1,
              payload: { objectType: 'dashboard' },
            })
        ),
        setReportClaimed: jest.fn().mockImplementation(() => ({ _seq_no: 1, _primary_term: 1 })),
      } as unknown as ReportingStore);
    mockReporting.getEventTracker = jest.fn().mockReturnValue(mockEventTracker);
    const task = new RunSingleReportTask({ reporting: mockReporting, config: configType, logger });
    jest
      // @ts-expect-error TS compilation fails: this overrides a private method of the RunSingleReportTask instance
      .spyOn(task, 'completeJob')
      .mockResolvedValueOnce({ _id: 'test', jobtype: 'test1', status: 'pending' } as never);
    const mockTaskManager = taskManagerMock.createStart();
    await task.init(mockTaskManager);

    const taskDef = task.getTaskDefinition();
    const taskRunner = taskDef.createTaskRunner({
      taskInstance: {
        id: 'random-task-id',
        params: { index: 'cool-reporting-index', id: 'test1', jobtype: 'test1', payload: {} },
      },
      fakeRequest: fakeRawRequest,
    } as unknown as RunContext);

    await taskRunner.run();

    expect(mockReporting.getEventTracker).toHaveBeenCalledWith('test', 'test1', 'dashboard');
    expect(mockEventTracker.claimJob).toHaveBeenCalledWith({
      timeSinceCreation: expect.any(Number),
      scheduleType: 'single',
    });
  });

  it.each(['failed', 'completed'])(
    'ends the task without running a report again that is already %s',
    async (status) => {
      const runTaskFn = jest.fn().mockResolvedValue({ content_type: 'application/pdf' });
      mockReporting.getExportTypesRegistry().register({
        id: 'test1',
        name: 'Test1',
        setup: jest.fn(),
        start: jest.fn(),
        createJob: () => new Promise(() => {}),
        runTask: runTaskFn,
        shouldNotifyUsage: () => true,
        getFeatureUsageName: () => 'Reporting: test1 single export',
        notifyUsage: jest.fn(),
        jobContentEncoding: 'base64',
        jobType: 'test1',
        validLicenses: [],
      } as unknown as ExportType);
      const setReportClaimed = jest.fn().mockResolvedValue({ _seq_no: 1, _primary_term: 1 });
      mockReporting.getStore = () =>
        Promise.resolve({
          findReportFromTask: jest.fn().mockImplementation(
            (report) =>
              new Report({
                ...report,
                _id: 'test',
                _index: '.reporting-foo-index-234',
                _seq_no: 1,
                _primary_term: 1,
                attempts: 1,
                status,
                payload: { objectType: 'dashboard' },
              })
          ),
          setReportClaimed,
        } as unknown as ReportingStore);
      const task = new RunSingleReportTask({
        reporting: mockReporting,
        config: configType,
        logger,
      });
      await task.init(taskManagerMock.createStart());

      // Kibana stopped after the outcome was saved and before the task was removed
      const run = task
        .getTaskDefinition()
        .createTaskRunner({
          taskInstance: {
            id: 'random-task-id',
            attempts: 2,
            params: { index: 'cool-reporting-index', id: 'test1', jobtype: 'test1', payload: {} },
          },
          fakeRequest: fakeRawRequest,
        } as unknown as RunContext)
        .run();

      const error = await run.catch((err: Error) => err);

      expect(error).toMatchInlineSnapshot(`[Error: Job test1 could not be claimed. Exiting...]`);
      // the task still has attempts left, and another run could only be rejected again
      expect(isUnrecoverableError(error as Error)).toBe(true);
      expect(setReportClaimed).not.toHaveBeenCalled();
      expect(runTaskFn).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining(`it is already ${status}`),
        }),
        expect.anything()
      );
    }
  );

  it('retries the task when the report could not be claimed for another reason', async () => {
    mockReporting.getStore = () =>
      Promise.resolve({
        findReportFromTask: jest.fn().mockRejectedValue(new Error('version conflict')),
      } as unknown as ReportingStore);
    const task = new RunSingleReportTask({
      reporting: mockReporting,
      config: configType,
      logger,
    });
    await task.init(taskManagerMock.createStart());

    const error = await task
      .getTaskDefinition()
      .createTaskRunner({
        taskInstance: {
          id: 'random-task-id',
          attempts: 1,
          params: { index: 'cool-reporting-index', id: 'test1', jobtype: 'test1', payload: {} },
        },
        fakeRequest: fakeRawRequest,
      } as unknown as RunContext)
      .run()
      .catch((err: Error) => err);

    expect(error).toMatchInlineSnapshot(`[Error: Job test1 could not be claimed. Exiting...]`);
    expect(isUnrecoverableError(error as Error)).toBe(false);
  });

  it.each([
    ['does not count the run after queuing for page-render-service', 1, 1, false],
    ['counts a retry after the run that followed queuing failed', 2, 2, true],
  ])('%s as an attempt', async (_name, taskAttempts, claimedAttempts, claimTracked) => {
    // room for the second attempt
    configType = createMockConfigSchema({ capture: { maxAttempts: 3 } });
    mockReporting = await createMockReportingCore(configType);
    mockReporting.getExportTypesRegistry().register({
      id: 'test1',
      name: 'Test1',
      setup: jest.fn(),
      start: jest.fn(),
      createJob: () => new Promise(() => {}),
      runTask: jest.fn().mockResolvedValue({ content_type: 'application/pdf' }),
      shouldNotifyUsage: () => true,
      getFeatureUsageName: () => 'Reporting: test1 single export',
      notifyUsage: jest.fn(),
      jobContentEncoding: 'base64',
      jobType: 'test1',
      validLicenses: [],
    } as unknown as ExportType);
    const setReportClaimed = jest.fn().mockResolvedValue({ _seq_no: 1, _primary_term: 1 });
    mockReporting.getStore = () =>
      Promise.resolve({
        findReportFromTask: jest.fn().mockImplementation(
          (report) =>
            new Report({
              ...report,
              _id: 'test',
              _index: '.reporting-foo-index-234',
              _seq_no: 1,
              _primary_term: 1,
              attempts: 1,
              payload: { objectType: 'dashboard' },
            })
        ),
        setReportClaimed,
      } as unknown as ReportingStore);
    mockReporting.getEventTracker = jest.fn().mockReturnValue(mockEventTracker);
    const task = new RunSingleReportTask({ reporting: mockReporting, config: configType, logger });
    jest
      // @ts-expect-error TS compilation fails: this overrides a private method of the RunSingleReportTask instance
      .spyOn(task, 'completeJob')
      .mockResolvedValueOnce({ _id: 'test', jobtype: 'test1', status: 'pending' } as never);
    await task.init(taskManagerMock.createStart());

    await task
      .getTaskDefinition()
      .createTaskRunner({
        taskInstance: {
          id: 'random-task-id',
          attempts: taskAttempts,
          state: { queued: true },
          params: { index: 'cool-reporting-index', id: 'test1', jobtype: 'test1', payload: {} },
        },
        fakeRequest: fakeRawRequest,
      } as unknown as RunContext)
      .run();

    expect(setReportClaimed).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ attempts: claimedAttempts })
    );
    expect(mockEventTracker.claimJob).toHaveBeenCalledTimes(claimTracked ? 1 : 0);
    expect(logger.info).toHaveBeenCalledWith(
      expect.stringContaining(`[attempts: ${claimedAttempts}]`),
      expect.anything()
    );
  });

  it('throws during reporting if Kibana starts shutting down', async () => {
    mockReporting.getExportTypesRegistry().register({
      id: 'noop',
      name: 'Noop',
      setup: jest.fn(),
      start: jest.fn(),
      createJob: () => new Promise(() => {}),
      runTask: () => new Promise(() => {}),
      shouldNotifyUsage: () => true,
      getFeatureUsageName: () => 'Reporting: pdf single export',
      notifyUsage: jest.fn(),
      jobContentExtension: 'pdf',
      jobType: 'noop',
      validLicenses: [],
    } as unknown as ExportType);
    const store = await mockReporting.getStore();
    store.setReportFailed = jest.fn(() =>
      Promise.resolve({
        _id: 'test',
        jobtype: 'noop',
        status: 'processing',
      } as unknown as estypes.UpdateUpdateWriteResponseBase<ReportDocument>)
    );
    const task = new RunSingleReportTask({ reporting: mockReporting, config: configType, logger });
    jest
      // @ts-expect-error TS compilation fails: this overrides a private method of the RunSingleReportTask instance
      .spyOn(task, 'claimJob')
      .mockResolvedValueOnce({ _id: 'test', jobtype: 'noop', status: 'pending' } as never);
    jest
      // @ts-expect-error TS compilation fails: this overrides a protected method of the RunSingleReportTask instance
      .spyOn(task, 'getEventTracker')
      // @ts-ignore
      .mockReturnValue(new EventTracker(coreSetupMock.analytics, 'jobId', 'exportTypeId', 'appId'));

    const mockTaskManager = taskManagerMock.createStart();
    await task.init(mockTaskManager);

    const taskDef = task.getTaskDefinition();
    const taskRunner = taskDef.createTaskRunner({
      taskInstance: {
        id: 'random-task-id',
        params: { index: 'cool-reporting-index', id: 'noop', jobtype: 'noop', payload: {} },
      },
      fakeRequest: fakeRawRequest,
    } as unknown as RunContext);

    const taskPromise = taskRunner.run();
    setImmediate(() => {
      mockReporting.pluginStop();
    });
    await taskPromise.catch(() => {});

    expect(store.setReportFailed).toHaveBeenLastCalledWith(
      expect.objectContaining({
        _id: 'test',
      }),
      expect.objectContaining({
        error: expect.objectContaining({
          message: `ReportingError(code: ${new KibanaShuttingDownError().code})`,
        }),
      })
    );
  });

  it('updates report with error message if error occurs during task run', async () => {
    configType = createMockConfigSchema({ capture: { maxAttempts: 3 } });
    mockReporting = await createMockReportingCore(configType);
    const runTaskFn = jest.fn().mockImplementation(() => {
      throw new Error('failure generating report');
    });
    mockReporting.getExportTypesRegistry().register({
      id: 'test1',
      name: 'Test1',
      setup: jest.fn(),
      start: jest.fn(),
      createJob: () => new Promise(() => {}),
      runTask: runTaskFn,
      shouldNotifyUsage: () => true,
      getFeatureUsageName: () => 'Reporting: test1 single export',
      notifyUsage: jest.fn(),
      jobContentEncoding: 'base64',
      jobType: 'test1',
      validLicenses: [],
    } as unknown as ExportType);
    const store = await mockReporting.getStore();
    store.setReportError = jest.fn(() =>
      Promise.resolve({
        _id: 'test',
        jobtype: 'test1',
        status: 'processing',
      } as unknown as estypes.UpdateUpdateWriteResponseBase<ReportDocument>)
    );
    store.setReportFailed = jest.fn();
    logger.info = jest.fn();
    logger.error = jest.fn();

    const task = new RunSingleReportTask({ reporting: mockReporting, config: configType, logger });
    jest
      // @ts-expect-error TS compilation fails: this overrides a private method of the RunSingleReportTask instance
      .spyOn(task, 'claimJob')
      .mockResolvedValueOnce({ _id: 'test', jobtype: 'test1', status: 'pending' } as never);
    const mockTaskManager = taskManagerMock.createStart();
    await task.init(mockTaskManager);
    const taskDef = task.getTaskDefinition();
    const taskRunner = taskDef.createTaskRunner({
      taskInstance: {
        id: 'random-task-id',
        attempts: 1,
        params: { index: 'cool-reporting-index', id: 'test1', jobtype: 'test1', payload: {} },
      },
      fakeRequest: fakeRawRequest,
    } as unknown as RunContext);

    await expect(() => taskRunner.run()).rejects.toThrow('failure generating report');

    expect(logger.error).toHaveBeenCalledWith(
      new Error(`Saving execution error for test1 job test: Error: failure generating report`),
      {
        tags: ['test'],
      }
    );
    expect(store.setReportFailed).not.toHaveBeenCalled();
    expect(store.setReportError).toHaveBeenCalledWith(
      {
        _id: 'test',
        jobtype: 'test1',
        status: 'pending',
      },
      {
        output: null,
        error: expect.objectContaining({ name: 'Error', message: 'failure generating report' }),
      }
    );
  });

  it('fails without running the export type when a serverless feature flag has disabled it', async () => {
    configType = createMockConfigSchema({ capture: { maxAttempts: 3 } });
    mockReporting = await createMockReportingCore(configType);
    const isExportTypeEnabled = jest
      .spyOn(mockReporting, 'isExportTypeEnabled')
      .mockResolvedValue(false);
    const runTaskFn = jest.fn();
    mockReporting.getExportTypesRegistry().register({
      id: 'test1',
      name: 'Test1',
      setup: jest.fn(),
      start: jest.fn(),
      createJob: () => new Promise(() => {}),
      runTask: runTaskFn,
      shouldNotifyUsage: () => true,
      getFeatureUsageName: () => 'Reporting: test1 single export',
      notifyUsage: jest.fn(),
      jobContentEncoding: 'base64',
      jobType: 'test1',
      validLicenses: [],
    } as unknown as ExportType);
    const store = await mockReporting.getStore();
    store.setReportError = jest.fn();
    store.setReportFailed = jest.fn();

    const task = new RunSingleReportTask({ reporting: mockReporting, config: configType, logger });
    jest
      // @ts-expect-error TS compilation fails: this overrides a private method of the RunSingleReportTask instance
      .spyOn(task, 'claimJob')
      .mockResolvedValueOnce({
        _id: 'test',
        jobtype: 'test1',
        status: 'pending',
        payload: {},
      } as never);
    await task.init(taskManagerMock.createStart());
    const taskRunner = task.getTaskDefinition().createTaskRunner({
      taskInstance: {
        id: 'random-task-id',
        attempts: 1,
        params: { index: 'cool-reporting-index', id: 'test1', jobtype: 'test1', payload: {} },
      },
      fakeRequest: fakeRawRequest,
    } as unknown as RunContext);

    const error = await taskRunner.run().catch((err: Error) => err);

    expect(error).toBeInstanceOf(ExportTypeUnavailableError);
    expect((error as Error).message).toContain('Export type test1 is disabled');
    expect(isUnrecoverableError(error as Error)).toBe(true);
    expect(getErrorSource(error as Error)).toBe(TaskErrorSource.USER);
    expect(isExportTypeEnabled).toHaveBeenCalledWith('test1', ScheduleType.SINGLE);
    expect(runTaskFn).not.toHaveBeenCalled();
    expect(store.setReportFailed).toHaveBeenCalled();
    expect(store.setReportError).not.toHaveBeenCalled();
  });

  it('fails without retrying when no export type is registered for the job type', async () => {
    configType = createMockConfigSchema({ capture: { maxAttempts: 3 } });
    mockReporting = await createMockReportingCore(configType);
    const store = await mockReporting.getStore();
    store.setReportError = jest.fn();
    store.setReportFailed = jest.fn();

    const task = new RunSingleReportTask({ reporting: mockReporting, config: configType, logger });
    jest
      // @ts-expect-error TS compilation fails: this overrides a private method of the RunSingleReportTask instance
      .spyOn(task, 'claimJob')
      .mockResolvedValueOnce({
        _id: 'test',
        jobtype: 'unregistered',
        status: 'pending',
        payload: {},
      } as never);
    await task.init(taskManagerMock.createStart());
    const taskRunner = task.getTaskDefinition().createTaskRunner({
      taskInstance: {
        id: 'random-task-id',
        attempts: 1,
        params: {
          index: 'cool-reporting-index',
          id: 'test1',
          jobtype: 'unregistered',
          payload: {},
        },
      },
      fakeRequest: fakeRawRequest,
    } as unknown as RunContext);

    const error = await taskRunner.run().catch((err: Error) => err);

    expect(error).toBeInstanceOf(ExportTypeUnavailableError);
    expect((error as Error).message).toContain('No export type from unregistered found');
    expect(isUnrecoverableError(error as Error)).toBe(true);
    expect(getErrorSource(error as Error)).toBe(TaskErrorSource.USER);
    expect(mockGetContentStream).not.toHaveBeenCalled();
    expect(store.setReportFailed).toHaveBeenCalled();
    expect(store.setReportError).not.toHaveBeenCalled();
  });

  it('catches stream error during performJob and rejects the operation', async () => {
    const runTaskFn = jest.fn().mockImplementation((opts: { stream: StreamMock }) => {
      const { stream } = opts;
      setImmediate(() => stream.fail());
      return new Promise(() => {}); // never resolve so the stream error throws
    });
    mockReporting.getExportTypesRegistry().register({
      id: 'test1',
      name: 'Test1',
      setup: jest.fn(),
      start: jest.fn(),
      createJob: () => new Promise(() => {}),
      runTask: runTaskFn,
      shouldNotifyUsage: () => true,
      getFeatureUsageName: () => 'Reporting: test1 single export',
      notifyUsage: jest.fn(),
      jobContentEncoding: 'base64',
      jobType: 'test1',
      validLicenses: [],
    } as unknown as ExportType);
    const store = await mockReporting.getStore();
    store.setReportError = jest.fn(() =>
      Promise.resolve({
        _id: 'test',
        jobtype: 'test1',
        status: 'processing',
      } as unknown as estypes.UpdateUpdateWriteResponseBase<ReportDocument>)
    );
    store.setReportFailed = jest.fn();
    logger.error = jest.fn();
    mockReporting.getEventTracker = jest.fn().mockReturnValue(mockEventTracker);

    const task = new RunSingleReportTask({ reporting: mockReporting, config: configType, logger });
    jest
      // @ts-expect-error TS compilation fails: this overrides a private method of the RunSingleReportTask instance
      .spyOn(task, 'claimJob')
      .mockResolvedValueOnce({
        _id: 'test1',
        _index: 'cool-reporting-index',
        jobtype: 'test1',
        status: 'pending',
      } as never);
    jest
      // @ts-expect-error TS compilation fails: this overrides a protected method of the RunSingleReportTask instance
      .spyOn(task, 'getEventTracker')
      // @ts-ignore
      .mockReturnValue(new EventTracker(coreSetupMock.analytics, 'jobId', 'exportTypeId', 'appId'));
    await task.init(taskManagerMock.createStart());

    const taskDef = task.getTaskDefinition();
    const taskRunner = taskDef.createTaskRunner({
      taskInstance: {
        id: 'random-task-id',
        params: { index: 'cool-reporting-index', id: 'test1', jobtype: 'test1', payload: {} },
      },
      fakeRequest: fakeRawRequest,
    } as unknown as RunContext);

    await expect(() => taskRunner.run()).rejects.toThrow('Stream failed');
    expect(store.setReportError).not.toHaveBeenCalled();
    expect(store.setReportFailed).toHaveBeenCalledWith(
      {
        _id: 'test1',
        _index: 'cool-reporting-index',
        jobtype: 'test1',
        status: 'pending',
      },
      {
        output: {
          content: 'ReportingError(code: unknown_error) "Stream failed"',
          content_type: null,
          error_code: 'unknown_error',
          size: 51,
          warnings: ['ReportingError(code: unknown_error) "Stream failed"'],
        },
        completed_at: expect.any(String),
        error: expect.objectContaining({ name: 'Error', message: 'Stream failed' }),
      }
    );
  });

  describe('timeout classification', () => {
    // Runs the task with a runTask implementation that resolves (with the given result) only
    // once the internal queue timeout cancels it - mirroring how the CSV searchsource path
    // returns partial data on timeout. Returns the error the task run rejected with.
    const runTimedOutTask = async (
      result: Partial<TaskRunResult>,
      { rejectOnCancel = false }: { rejectOnCancel?: boolean } = {}
    ): Promise<Error | undefined> => {
      // A 1ms queue timeout ensures the internal timer cancels the run promptly.
      configType = createMockConfigSchema({ queue: { timeout: 1 } });
      mockReporting = await createMockReportingCore(configType);

      const runTaskFn = jest.fn().mockImplementation(
        ({ cancellationToken }: { cancellationToken: CancellationToken }) =>
          new Promise<TaskRunResult>((resolve, reject) => {
            cancellationToken.on(() => {
              if (rejectOnCancel) {
                // Mirror takeUntil-based export types (PDF/PNG): the stream completes empty on
                // cancel, so lastValueFrom rejects rather than resolving with partial data.
                reject(new Error('no elements in sequence'));
              } else {
                resolve(result as TaskRunResult);
              }
            });
          })
      );
      mockReporting.getExportTypesRegistry().register({
        id: 'test1',
        name: 'Test1',
        setup: jest.fn(),
        start: jest.fn(),
        createJob: () => new Promise(() => {}),
        runTask: runTaskFn,
        shouldNotifyUsage: () => true,
        getFeatureUsageName: () => 'Reporting: test1 single export',
        notifyUsage: jest.fn(),
        jobContentEncoding: 'base64',
        jobType: 'test1',
        validLicenses: [],
      } as unknown as ExportType);
      const store = await mockReporting.getStore();
      store.setReportError = jest.fn();
      store.setReportFailed = jest.fn(() =>
        Promise.resolve({
          _id: 'test1',
          jobtype: 'test1',
          status: 'failed',
        } as unknown as estypes.UpdateUpdateWriteResponseBase<ReportDocument>)
      );
      logger.error = jest.fn();
      mockReporting.getEventTracker = jest.fn().mockReturnValue(mockEventTracker);

      const task = new RunSingleReportTask({
        reporting: mockReporting,
        config: configType,
        logger,
      });
      jest
        // @ts-expect-error TS compilation fails: this overrides a private method of the RunSingleReportTask instance
        .spyOn(task, 'claimJob')
        .mockResolvedValueOnce({
          _id: 'test1',
          _index: 'cool-reporting-index',
          jobtype: 'test1',
          status: 'pending',
        } as never);
      await task.init(taskManagerMock.createStart());

      const taskDef = task.getTaskDefinition();
      const taskRunner = taskDef.createTaskRunner({
        taskInstance: {
          id: 'random-task-id',
          params: { index: 'cool-reporting-index', id: 'test1', jobtype: 'test1', payload: {} },
        },
        fakeRequest: fakeRawRequest,
      } as unknown as RunContext);

      let thrownError: Error | undefined;
      await taskRunner.run().catch((err) => {
        thrownError = err;
      });
      return thrownError;
    };

    beforeEach(() => {
      // Use a fresh stream so the dangling error listener left on timeout doesn't leak across tests.
      mockStream = createStreamMock();
    });

    it('throws a QueueTimeoutError when the run times out', async () => {
      const error = await runTimedOutTask({ content_type: 'text/csv', warnings: [] });
      expect(error).toBeInstanceOf(QueueTimeoutError);
    });

    it('classifies a timed-out run as a user error when the result has user_error', async () => {
      const error = await runTimedOutTask({
        content_type: 'text/csv',
        warnings: ['row count mismatch'],
        user_error: true,
      });
      expect(error).toBeInstanceOf(QueueTimeoutError);
      expect(getErrorSource(error!)).toEqual(TaskErrorSource.USER);
    });

    it('does not classify a timed-out run as a user error when user_error is falsy', async () => {
      const error = await runTimedOutTask({ content_type: 'text/csv', warnings: [] });
      expect(error).toBeInstanceOf(QueueTimeoutError);
      expect(getErrorSource(error!)).not.toEqual(TaskErrorSource.USER);
    });

    it('classifies a timed-out run as a QueueTimeoutError even when runTask rejects on cancel', async () => {
      const error = await runTimedOutTask(
        { content_type: 'application/pdf', warnings: [] },
        { rejectOnCancel: true }
      );
      expect(error).toBeInstanceOf(QueueTimeoutError);
      expect(getErrorSource(error!)).not.toEqual(TaskErrorSource.USER);
    });
  });

  it('updates report with error message and failed status if error occurs during task run during last attempt', async () => {
    const runTaskFn = jest.fn().mockImplementation(() => {
      throw new Error('failure generating report');
    });

    mockReporting.getExportTypesRegistry().register({
      id: 'test1',
      name: 'Test1',
      setup: jest.fn(),
      start: jest.fn(),
      createJob: () => new Promise(() => {}),
      runTask: runTaskFn,
      shouldNotifyUsage: () => true,
      getFeatureUsageName: () => 'Reporting: test1 single export',
      notifyUsage: jest.fn(),
      jobContentEncoding: 'base64',
      jobType: 'test1',
      validLicenses: [],
    } as unknown as ExportType);
    const store = await mockReporting.getStore();
    store.setReportFailed = jest.fn(() =>
      Promise.resolve({
        _id: 'test',
        jobtype: 'test1',
        status: 'processing',
      } as unknown as estypes.UpdateUpdateWriteResponseBase<ReportDocument>)
    );
    store.setReportError = jest.fn();
    logger.info = jest.fn();
    logger.error = jest.fn();

    const task = new RunSingleReportTask({ reporting: mockReporting, config: configType, logger });
    jest
      // @ts-expect-error TS compilation fails: this overrides a private method of the RunSingleReportTask instance
      .spyOn(task, 'claimJob')
      .mockResolvedValueOnce({ _id: 'test', jobtype: 'test1', status: 'pending' } as never);
    jest
      // @ts-expect-error TS compilation fails: this overrides a protected method of the RunSingleReportTask instance
      .spyOn(task, 'getEventTracker')
      // @ts-ignore
      .mockReturnValue(new EventTracker(coreSetupMock.analytics, 'jobId', 'exportTypeId', 'appId'));
    const mockTaskManager = taskManagerMock.createStart();
    await task.init(mockTaskManager);
    const taskDef = task.getTaskDefinition();
    const taskRunner = taskDef.createTaskRunner({
      taskInstance: {
        id: 'random-task-id',
        attempts: 3,
        params: { index: 'cool-reporting-index', id: 'test1', jobtype: 'test1', payload: {} },
      },
      fakeRequest: fakeRawRequest,
    } as unknown as RunContext);

    await expect(() => taskRunner.run()).rejects.toThrow('failure generating report');

    expect(logger.error).toHaveBeenCalledWith(
      new Error(`Saving execution error for test1 job test: Error: failure generating report`),
      { tags: ['test'] }
    );
    expect(store.setReportError).not.toHaveBeenCalled();
    expect(store.setReportFailed).toHaveBeenCalledWith(
      {
        _id: 'test',
        jobtype: 'test1',
        status: 'pending',
      },
      {
        output: {
          content: `ReportingError(code: unknown_error) \"failure generating report\"`,
          content_type: null,
          error_code: 'unknown_error',
          size: 63,
          warnings: [`ReportingError(code: unknown_error) \"failure generating report\"`],
        },
        completed_at: expect.any(String),
        error: expect.objectContaining({ name: 'Error', message: 'failure generating report' }),
      }
    );
  });

  describe('errors that are not retried', () => {
    const setupFailingTask = async (error: Error) => {
      configType = createMockConfigSchema({ capture: { maxAttempts: 3 } });
      mockReporting = await createMockReportingCore(configType);
      mockReporting.getExportTypesRegistry().register({
        id: 'test1',
        name: 'Test1',
        setup: jest.fn(),
        start: jest.fn(),
        createJob: () => new Promise(() => {}),
        runTask: jest.fn().mockRejectedValue(error),
        shouldNotifyUsage: () => true,
        getFeatureUsageName: () => 'Reporting: test1 single export',
        notifyUsage: jest.fn(),
        jobContentEncoding: 'base64',
        jobType: 'test1',
        validLicenses: [],
      } as unknown as ExportType);
      const store = await mockReporting.getStore();
      store.setReportFailed = jest.fn().mockResolvedValue({ _id: 'test', jobtype: 'test1' });
      store.setReportError = jest.fn().mockResolvedValue({ _id: 'test', jobtype: 'test1' });
      logger.info = jest.fn();
      logger.error = jest.fn();

      const task = new RunSingleReportTask({
        reporting: mockReporting,
        config: configType,
        logger,
      });
      jest
        // @ts-expect-error TS compilation fails: this overrides a private method of the RunSingleReportTask instance
        .spyOn(task, 'claimJob')
        .mockResolvedValueOnce({ _id: 'test', jobtype: 'test1', status: 'pending' } as never);
      jest
        // @ts-expect-error TS compilation fails: this overrides a protected method of the RunSingleReportTask instance
        .spyOn(task, 'getEventTracker')
        .mockReturnValue(mockEventTracker as never);
      await task.init(taskManagerMock.createStart());
      const taskRunner = task.getTaskDefinition().createTaskRunner({
        taskInstance: {
          id: 'random-task-id',
          attempts: 1, // the first of three attempts
          params: { index: 'cool-reporting-index', id: 'test1', jobtype: 'test1', payload: {} },
        },
        fakeRequest: fakeRawRequest,
      } as unknown as RunContext);

      const run = (): Promise<Error> =>
        taskRunner.run().then(
          () => {
            throw new Error('Expected the task run to fail');
          },
          (runError: Error) => runError
        );

      return { store, run };
    };

    it('fails the report on its first attempt when the browser closed unexpectedly', async () => {
      const { store, run } = await setupFailingTask(
        new errors.BrowserClosedUnexpectedly('Browser was closed unexpectedly!')
      );

      const error = await run();

      expect(isUnrecoverableError(error)).toBe(true);
      expect(store.setReportError).not.toHaveBeenCalled();
      expect(store.setReportFailed).toHaveBeenCalledWith(
        expect.objectContaining({ _id: 'test' }),
        expect.objectContaining({
          completed_at: expect.any(String),
          output: expect.objectContaining({
            error_code: 'browser_unexpectedly_closed_error',
            content: expect.stringContaining('the browser closed unexpectedly'),
          }),
        })
      );
      expect(logger.info).toHaveBeenCalledWith(
        expect.stringContaining('failed and will not be retried, as it would likely fail again'),
        { tags: ['test1'] }
      );
    });

    it('fails the report on its first attempt when the PDF worker ran out of memory', async () => {
      const { store, run } = await setupFailingTask(
        new errors.PdfWorkerOutOfMemoryError('Cannot generate PDF due to low memory')
      );

      const error = await run();

      expect(isUnrecoverableError(error)).toBe(true);
      expect(store.setReportError).not.toHaveBeenCalled();
      expect(store.setReportFailed).toHaveBeenCalledWith(
        expect.objectContaining({ _id: 'test' }),
        expect.objectContaining({
          output: expect.objectContaining({
            error_code: 'pdf_worker_out_of_memory_error',
            content: expect.stringContaining('insufficient memory'),
          }),
        })
      );
    });

    it('keeps the task when the failed status could not be saved', async () => {
      const { store, run } = await setupFailingTask(
        new errors.BrowserClosedUnexpectedly('Browser was closed unexpectedly!')
      );
      store.setReportFailed = jest.fn().mockRejectedValue(new Error('version conflict'));

      const error = await run();

      // removing the task would leave the report processing forever
      expect(isUnrecoverableError(error)).toBe(false);
      expect(store.setReportFailed).toHaveBeenCalledTimes(1);
    });

    it('still retries a failed screenshot capture', async () => {
      const { store, run } = await setupFailingTask(
        new errors.FailedToCaptureScreenshot('Protocol error: Internal error')
      );

      const error = await run();

      expect(isUnrecoverableError(error)).toBe(false);
      expect(store.setReportFailed).not.toHaveBeenCalled();
      expect(store.setReportError).toHaveBeenCalledTimes(1);
    });
  });

  describe('when the previous attempt did not record an outcome', () => {
    const setupRerunTask = async ({
      jobType = 'PNGV2',
      report = {},
      state = {},
      maxAttempts = 3,
    }: {
      jobType?: string;
      report?: Partial<ReportSource>;
      state?: object;
      maxAttempts?: number;
    } = {}) => {
      configType = createMockConfigSchema({ capture: { maxAttempts } });
      mockReporting = await createMockReportingCore(configType);
      const runTaskFn = jest.fn().mockResolvedValue({ content_type: 'image/png' });
      // stands in for the real export type of the job type
      jest.spyOn(mockReporting.getExportTypesRegistry(), 'getByJobType').mockReturnValue({
        id: 'test1',
        name: 'Test1',
        setup: jest.fn(),
        start: jest.fn(),
        createJob: () => new Promise(() => {}),
        runTask: runTaskFn,
        shouldNotifyUsage: () => true,
        getFeatureUsageName: () => 'Reporting: test1 single export',
        notifyUsage: jest.fn(),
        jobContentEncoding: 'base64',
        jobType,
        validLicenses: [],
      } as unknown as ExportType);
      // Kibana stopped during the first of three attempts
      const interruptedReport = new SavedReport({
        _id: 'test1',
        _index: '.reporting-foo-index-234',
        _seq_no: 1,
        _primary_term: 1,
        jobtype: jobType,
        payload: { objectType: 'dashboard' } as ReportSource['payload'],
        status: JOB_STATUS.PROCESSING,
        attempts: 1,
        process_expiration: '2026-11-17T12:04:00.000Z',
        ...report,
      });
      const store = {
        findReportFromTask: jest.fn().mockResolvedValue(interruptedReport),
        setReportClaimed: jest.fn().mockResolvedValue({ _seq_no: 2, _primary_term: 1 }),
        setReportCompleted: jest.fn().mockResolvedValue({ _seq_no: 3, _primary_term: 1 }),
        setReportFailed: jest.fn().mockResolvedValue({}),
        setReportError: jest.fn().mockResolvedValue({}),
      };
      mockReporting.getStore = () => Promise.resolve(store as unknown as ReportingStore);
      mockReporting.getEventTracker = jest.fn().mockReturnValue(mockEventTracker);
      const { asInternalUser: esClient } = await mockReporting.getEsClient();
      (esClient.get as unknown as jest.Mock).mockResolvedValue({ _seq_no: 1, _primary_term: 1 });
      logger.info = jest.fn();
      logger.warn = jest.fn();
      logger.error = jest.fn();

      const task = new RunSingleReportTask({
        reporting: mockReporting,
        config: configType,
        logger,
      });
      await task.init(taskManagerMock.createStart());
      const taskRunner = task.getTaskDefinition().createTaskRunner({
        taskInstance: {
          id: 'random-task-id',
          attempts: (interruptedReport.attempts ?? 0) + 1,
          state,
          params: { index: '.reporting-foo-index-234', id: 'test1', jobtype: jobType, payload: {} },
        },
        fakeRequest: fakeRawRequest,
      } as unknown as RunContext);

      const run = (): Promise<Error | undefined> =>
        taskRunner.run().then(
          () => undefined,
          (runError: Error) => runError
        );

      return { store, run, runTaskFn, interruptedReport, esClient };
    };

    it.each([['PNGV2'], ['printable_pdf_v2'], ['printable_pdf']])(
      'generates a %s report once more when Kibana stopped during its first attempt',
      async (jobType) => {
        const { store, run, runTaskFn } = await setupRerunTask({ jobType });

        expect(await run()).toBeUndefined();

        expect(runTaskFn).toHaveBeenCalledTimes(1);
        expect(store.setReportClaimed).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ attempts: 2 })
        );
        expect(store.setReportFailed).not.toHaveBeenCalled();
        expect(logger.warn).toHaveBeenCalledWith(
          'Report test1 did not record the outcome of attempt 1, most likely because Kibana stopped unexpectedly. It will be generated again.',
          { tags: ['test1'] }
        );
      }
    );

    it.each([['PNGV2'], ['printable_pdf_v2'], ['printable_pdf']])(
      'fails a %s report instead of generating it a third time',
      async (jobType) => {
        const { store, run, runTaskFn, interruptedReport } = await setupRerunTask({
          jobType,
          report: { attempts: 2 },
        });

        const error = await run();

        expect(runTaskFn).not.toHaveBeenCalled();
        // the report keeps the number of attempts that ran
        expect(store.setReportClaimed).not.toHaveBeenCalled();
        expect(store.setReportFailed).toHaveBeenCalledWith(
          interruptedReport,
          expect.objectContaining({
            completed_at: expect.any(String),
            output: expect.objectContaining({
              error_code: 'kibana_stopped_unexpectedly_error',
              content: expect.stringContaining('Kibana stopped unexpectedly'),
            }),
          })
        );
        // removes the task
        expect(isUnrecoverableError(error!)).toBe(true);
        expect(logger.warn).toHaveBeenCalledWith(
          'Report test1 did not record the outcome of attempt 2, most likely because Kibana stopped unexpectedly. It will not be generated again.',
          { tags: ['test1'] }
        );
      }
    );

    it('does not overwrite an outcome that the earlier attempt saved in the meantime', async () => {
      const { store, run, interruptedReport, esClient } = await setupRerunTask({
        report: { attempts: 2 },
      });
      // the earlier attempt was still running, and has completed the report since it was read
      (esClient.get as unknown as jest.Mock).mockResolvedValue({ _seq_no: 2, _primary_term: 1 });

      await run();

      // saved against the report as it was read, so that Elasticsearch rejects the write
      expect(esClient.get).not.toHaveBeenCalled();
      expect(store.setReportFailed).toHaveBeenCalledWith(interruptedReport, expect.anything());
      expect(interruptedReport._seq_no).toBe(1);
    });

    it('keeps the task when the failed status could not be saved', async () => {
      const { store, run, runTaskFn } = await setupRerunTask({ report: { attempts: 2 } });
      store.setReportFailed.mockRejectedValue(new Error('version conflict'));

      const error = await run();

      // the next run tries to save it again
      expect(isUnrecoverableError(error!)).toBe(false);
      expect(runTaskFn).not.toHaveBeenCalled();
    });

    it.each([[1], [2]])(
      'generates a report of another type again after attempt %d',
      async (attempts) => {
        const { store, run, runTaskFn } = await setupRerunTask({
          jobType: 'csv_searchsource',
          report: { attempts },
        });

        expect(await run()).toBeUndefined();

        expect(runTaskFn).toHaveBeenCalledTimes(1);
        expect(store.setReportClaimed).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ attempts: attempts + 1 })
        );
        expect(store.setReportFailed).not.toHaveBeenCalled();
        expect(logger.warn).toHaveBeenCalledWith(
          expect.stringContaining('It will be generated again.'),
          { tags: ['test1'] }
        );
      }
    );

    it('fails a report whose only attempt was interrupted', async () => {
      const { store, run, runTaskFn } = await setupRerunTask({ maxAttempts: 1 });

      const error = await run();

      expect(runTaskFn).not.toHaveBeenCalled();
      expect(store.setReportFailed).toHaveBeenCalledTimes(1);
      expect(isUnrecoverableError(error!)).toBe(true);
    });

    it('fails a report of another type when Kibana stopped during its last attempt', async () => {
      const { store, run, runTaskFn } = await setupRerunTask({
        jobType: 'csv_searchsource',
        report: { attempts: 3 },
      });

      const error = await run();

      expect(runTaskFn).not.toHaveBeenCalled();
      expect(store.setReportClaimed).not.toHaveBeenCalled();
      expect(store.setReportFailed).toHaveBeenCalledWith(
        expect.objectContaining({ _id: 'test1' }),
        expect.objectContaining({
          output: expect.objectContaining({ error_code: 'kibana_stopped_unexpectedly_error' }),
        })
      );
      expect(isUnrecoverableError(error!)).toBe(true);
    });

    it('generates the report again when page-render-service renders it', async () => {
      const { store, run, runTaskFn } = await setupRerunTask({ report: { attempts: 2 } });
      const startDeps = await mockReporting.getPluginStartDeps();
      jest.spyOn(mockReporting, 'getPluginStartDeps').mockResolvedValue({
        ...startDeps,
        pageRenderScreenshotting: createMockScreenshottingStart(),
      });

      expect(await run()).toBeUndefined();

      expect(runTaskFn).toHaveBeenCalledTimes(1);
      expect(store.setReportFailed).not.toHaveBeenCalled();
    });

    it.each([
      ['a pending report that no attempt claimed', { status: JOB_STATUS.PENDING, attempts: 0 }],
      ['a report whose last attempt recorded an error', { attempts: 2, process_expiration: null }],
    ])('generates %s', async (_name, report) => {
      const { store, run, runTaskFn } = await setupRerunTask({ report });

      expect(await run()).toBeUndefined();

      expect(runTaskFn).toHaveBeenCalledTimes(1);
      expect(store.setReportFailed).not.toHaveBeenCalled();
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('generates a report that was only queuing for page-render-service', async () => {
      const { store, run, runTaskFn } = await setupRerunTask({
        report: { attempts: 0 },
        state: { queued: true },
      });

      expect(await run()).toBeUndefined();

      expect(runTaskFn).toHaveBeenCalledTimes(1);
      expect(store.setReportFailed).not.toHaveBeenCalled();
    });

    it('does not generate a report that has no attempts left', async () => {
      // Task Manager allows one attempt more than the report gets
      const { store, run, runTaskFn } = await setupRerunTask({
        report: { status: JOB_STATUS.FAILED, attempts: 3 },
      });

      const error = await run();

      expect(error).toEqual(new Error('Job test1 could not be claimed. Exiting...'));
      expect(runTaskFn).not.toHaveBeenCalled();
      expect(store.setReportClaimed).not.toHaveBeenCalled();
      expect(store.setReportFailed).not.toHaveBeenCalled();
    });
  });

  it('ends the task when the last attempt fails, as Task Manager allows one more', async () => {
    configType = createMockConfigSchema({ capture: { maxAttempts: 3 } });
    mockReporting = await createMockReportingCore(configType);
    mockReporting.getExportTypesRegistry().register({
      id: 'test1',
      name: 'Test1',
      setup: jest.fn(),
      start: jest.fn(),
      createJob: () => new Promise(() => {}),
      runTask: jest.fn().mockRejectedValue(new Error('failure generating report')),
      shouldNotifyUsage: () => true,
      getFeatureUsageName: () => 'Reporting: test1 single export',
      notifyUsage: jest.fn(),
      jobContentEncoding: 'base64',
      jobType: 'test1',
      validLicenses: [],
    } as unknown as ExportType);
    const store = await mockReporting.getStore();
    store.setReportFailed = jest.fn().mockResolvedValue({ _id: 'test', jobtype: 'test1' });
    const task = new RunSingleReportTask({ reporting: mockReporting, config: configType, logger });
    jest
      // @ts-expect-error TS compilation fails: this overrides a private method of the RunSingleReportTask instance
      .spyOn(task, 'claimJob')
      .mockResolvedValueOnce({ _id: 'test', jobtype: 'test1', status: 'pending' } as never);
    jest
      // @ts-expect-error TS compilation fails: this overrides a protected method of the RunSingleReportTask instance
      .spyOn(task, 'getEventTracker')
      .mockReturnValue(mockEventTracker as never);
    await task.init(taskManagerMock.createStart());
    const taskDefinition = task.getTaskDefinition();
    const taskRunner = taskDefinition.createTaskRunner({
      taskInstance: {
        id: 'random-task-id',
        attempts: 3,
        params: { index: 'cool-reporting-index', id: 'test1', jobtype: 'test1', payload: {} },
      },
      fakeRequest: fakeRawRequest,
    } as unknown as RunContext);

    const error = await taskRunner.run().catch((runError: Error) => runError);

    expect(taskDefinition.maxAttempts).toBe(4);
    expect(store.setReportFailed).toHaveBeenCalledTimes(1);
    expect(isUnrecoverableError(error as Error)).toBe(true);
  });

  // Regression test for https://github.com/elastic/kibana/issues/255230 and
  // https://github.com/elastic/kibana/issues/234877: when the job fails after the stream advances
  // the doc's seq_no, the failure-status write must refresh the OCC values, else setReportFailed
  // hits a version conflict and the report stays "processing".
  it('updates the failure status with fresh seq_no/primary_term when the job fails after the stream has flushed', async () => {
    const claimSeqNo = 10;
    const claimPrimaryTerm = 20;
    // the doc's actual seq_no/primary_term after the stream's writeHead advanced it
    const freshSeqNo = 42;
    const freshPrimaryTerm = 21;

    const runTaskFn = jest.fn().mockImplementation(() => {
      throw new Error('failure generating report');
    });
    mockReporting.getExportTypesRegistry().register({
      id: 'test1',
      name: 'Test1',
      setup: jest.fn(),
      start: jest.fn(),
      createJob: () => new Promise(() => {}),
      runTask: runTaskFn,
      shouldNotifyUsage: () => true,
      getFeatureUsageName: () => 'Reporting: test1 single export',
      notifyUsage: jest.fn(),
      jobContentEncoding: 'base64',
      jobType: 'test1',
      validLicenses: [],
    } as unknown as ExportType);

    const stream = createStreamMock({ seqNo: freshSeqNo, primaryTerm: freshPrimaryTerm });
    mockGetContentStream.mockImplementation(() => stream);

    // refreshReportSeqNo re-fetches the doc; return the advanced values
    const { asInternalUser: esClient } = await mockReporting.getEsClient();
    (esClient.get as unknown as jest.Mock).mockResolvedValue({
      _id: 'test1',
      _index: 'cool-reporting-index',
      _seq_no: freshSeqNo,
      _primary_term: freshPrimaryTerm,
      found: true,
      _source: { jobtype: 'test1', status: 'processing' },
    });

    const store = await mockReporting.getStore();
    store.setReportFailed = jest.fn(() =>
      Promise.resolve({
        _id: 'test1',
        jobtype: 'test1',
        status: 'failed',
      } as unknown as estypes.UpdateUpdateWriteResponseBase<ReportDocument>)
    );
    store.setReportError = jest.fn();

    const task = new RunSingleReportTask({ reporting: mockReporting, config: configType, logger });
    jest
      // @ts-expect-error TS compilation fails: this overrides a private method of the RunSingleReportTask instance
      .spyOn(task, 'claimJob')
      .mockResolvedValueOnce({
        _id: 'test1',
        _index: 'cool-reporting-index',
        _seq_no: claimSeqNo,
        _primary_term: claimPrimaryTerm,
        jobtype: 'test1',
        status: 'processing',
      } as never);
    jest
      // @ts-expect-error TS compilation fails: this overrides a protected method of the RunSingleReportTask instance
      .spyOn(task, 'getEventTracker')
      // @ts-ignore
      .mockReturnValue(new EventTracker(coreSetupMock.analytics, 'jobId', 'exportTypeId', 'appId'));
    const mockTaskManager = taskManagerMock.createStart();
    await task.init(mockTaskManager);

    const taskDef = task.getTaskDefinition();
    const taskRunner = taskDef.createTaskRunner({
      taskInstance: {
        id: 'random-task-id',
        attempts: 3, // last attempt, so the failure status is written via setReportFailed
        params: { index: 'cool-reporting-index', id: 'test1', jobtype: 'test1', payload: {} },
      },
      fakeRequest: fakeRawRequest,
    } as unknown as RunContext);

    await expect(() => taskRunner.run()).rejects.toThrow('failure generating report');

    // the status update must target the doc's current (refreshed) values, not the claim-time ones
    expect(store.setReportFailed).toHaveBeenCalledWith(
      expect.objectContaining({
        _id: 'test1',
        _seq_no: freshSeqNo,
        _primary_term: freshPrimaryTerm,
      }),
      expect.objectContaining({
        error: expect.objectContaining({ message: 'failure generating report' }),
      })
    );
  });
  describe('page-render-service retries', () => {
    const CREATED_AT = '2026-10-14T12:00:00.000Z';
    const CLAIMED_RUN_AT = new Date(CREATED_AT);

    async function runFailingWith(
      error: Error,
      {
        state = {},
        attempts = 1,
        reportAttempts = 1,
      }: { state?: object; attempts?: number; reportAttempts?: number } = {}
    ) {
      configType = createMockConfigSchema({ capture: { maxAttempts: 3 } });
      mockReporting = await createMockReportingCore(configType);
      const runTaskFn = jest.fn().mockRejectedValue(error);
      mockReporting.getExportTypesRegistry().register({
        id: 'test1',
        name: 'Test1',
        setup: jest.fn(),
        start: jest.fn(),
        createJob: () => new Promise(() => {}),
        runTask: runTaskFn,
        shouldNotifyUsage: () => true,
        getFeatureUsageName: () => 'Reporting: test1 single export',
        notifyUsage: jest.fn(),
        jobContentEncoding: 'base64',
        jobType: 'test1',
        validLicenses: [],
      } as unknown as ExportType);
      const store = await mockReporting.getStore();
      store.setReportError = jest.fn().mockResolvedValue({});
      store.setReportFailed = jest.fn().mockResolvedValue({});
      const getEventLogger = mockReporting.getEventLogger.bind(mockReporting);
      const logRetry = jest.fn();
      jest
        .spyOn(mockReporting, 'getEventLogger')
        .mockImplementation((...args) => Object.assign(getEventLogger(...args), { logRetry }));

      const task = new RunSingleReportTask({
        reporting: mockReporting,
        config: configType,
        logger,
      });
      jest
        // @ts-expect-error TS compilation fails: this overrides a private method of the RunSingleReportTask instance
        .spyOn(task, 'claimJob')
        .mockResolvedValueOnce({
          _id: 'test',
          jobtype: 'test1',
          status: 'pending',
          created_at: CREATED_AT,
          attempts: reportAttempts,
        } as never);
      jest
        // @ts-expect-error TS compilation fails: this overrides a protected method of the RunSingleReportTask instance
        .spyOn(task, 'getEventTracker')
        .mockReturnValue(mockEventTracker);
      await task.init(taskManagerMock.createStart());
      const taskRunner = task.getTaskDefinition().createTaskRunner({
        taskInstance: {
          id: 'random-task-id',
          attempts,
          state,
          runAt: CLAIMED_RUN_AT,
          params: {
            index: 'cool-reporting-index',
            id: 'test1',
            jobtype: 'test1',
            payload: {},
            created_at: CREATED_AT,
          },
        },
        fakeRequest: fakeRawRequest,
      } as unknown as RunContext);

      return { result: taskRunner.run(), store, runTaskFn, logRetry };
    }

    it('tells the render which report it is for, and how old it is', async () => {
      const { result, runTaskFn } = await runFailingWith(new RenderServiceSaturatedError());
      await result;

      expect(runTaskFn.mock.calls[0][0].taskInstanceFields).toMatchObject({
        report: { id: 'test1', createdAt: new Date(CREATED_AT) },
        canHandBack: true,
      });
    });

    it('times its wait from its first run, and keeps that across runs', async () => {
      const firstRunAt = Date.parse('2026-10-14T12:03:00.000Z');
      const { result, runTaskFn } = await runFailingWith(new RenderServiceSaturatedError(), {
        state: { queued: true, firstRunAt },
      });

      await expect(result).resolves.toMatchObject({ state: { firstRunAt } });
      expect(runTaskFn.mock.calls[0][0].taskInstanceFields.report.firstRunAt).toEqual(
        new Date(firstRunAt)
      );
    });

    it('tells the render when its wait restarted after a failed render', async () => {
      const waitingSince = Date.parse('2026-10-14T12:05:00.000Z');
      const { result, runTaskFn } = await runFailingWith(new RenderServiceSaturatedError(), {
        state: { queued: false, waitingSince },
      });
      await result;

      expect(runTaskFn.mock.calls[0][0].taskInstanceFields.report.waitingSince).toEqual(
        new Date(waitingSince)
      );
    });

    it('hands a report waiting for capacity back to Task Manager without recording an error', async () => {
      const { result, store, logRetry } = await runFailingWith(new RenderServiceSaturatedError(), {
        state: { unavailableRuns: 1 },
      });

      await expect(result).resolves.toEqual({
        // Keeps its place ahead of reports queued after it.
        runAt: CLAIMED_RUN_AT,
        state: { unavailableRuns: 1, queued: true, firstRunAt: expect.any(Number) },
      });
      // Closes the execution the run started, without calling it an error.
      expect(logRetry).toHaveBeenCalledTimes(1);
      expect(store.setReportError).not.toHaveBeenCalled();
      expect(store.setReportFailed).not.toHaveBeenCalled();
    });

    it('reschedules an unreachable service as queuing, not an attempt', async () => {
      const { result } = await runFailingWith(new RenderServiceUnavailableError('down'));

      const resolved = await result;
      expect(resolved).toEqual({
        runAt: expect.any(Date),
        state: { unavailableRuns: 1, queued: true, firstRunAt: expect.any(Number) },
      });
      expect((resolved as { runAt: Date }).runAt.getTime()).toBeGreaterThan(Date.now());
    });

    it('reschedules a failed render as another attempt', async () => {
      const { result, store } = await runFailingWith(new RenderFailedError('boom'));

      const resolved = await result;
      expect(resolved).toEqual({
        runAt: expect.any(Date),
        state: {
          unavailableRuns: 0,
          queued: false,
          firstRunAt: expect.any(Number),
          waitingSince: expect.any(Number),
        },
      });
      expect((resolved as { runAt: Date }).runAt.getTime()).toBeGreaterThan(Date.now());
      expect(store.setReportError).toHaveBeenCalled();
      expect(store.setReportFailed).not.toHaveBeenCalled();
    });

    it('fails a rejected request on its first attempt, without spending the rest', async () => {
      const { result, store } = await runFailingWith(new RenderRequestRejectedError('bad'));

      const error = await result.catch((e: Error) => e);
      expect(error).toBeInstanceOf(RenderRequestRejectedError);
      expect(isUnrecoverableError(error as Error)).toBe(true);
      expect(store.setReportFailed).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          output: expect.objectContaining({ error_code: 'render_request_rejected_error' }),
        })
      );
    });

    it("fails for good once a failed render has used the report's attempts", async () => {
      const { result, store } = await runFailingWith(new RenderFailedError('boom'), {
        reportAttempts: 3,
      });

      const error = await result.catch((e: Error) => e);
      expect(isUnrecoverableError(error as Error)).toBe(true);
      expect(store.setReportFailed).toHaveBeenCalled();
    });

    it("fails for good when any error ends the report's last attempt after a reschedule", async () => {
      // A reschedule restarted Task Manager's count, so it alone would run the report again.
      const { result, store } = await runFailingWith(new Error('boom'), {
        state: { unavailableRuns: 0, queued: false },
        attempts: 1,
        reportAttempts: 3,
      });

      const error = await result.catch((e: Error) => e);
      expect(isUnrecoverableError(error as Error)).toBe(true);
      expect(store.setReportFailed).toHaveBeenCalled();
    });
  });
});
