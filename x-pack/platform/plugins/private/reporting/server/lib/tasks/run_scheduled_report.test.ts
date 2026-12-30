/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Transform } from 'stream';
import type { estypes } from '@elastic/elasticsearch';
import { errors as EsErrors } from '@elastic/elasticsearch';
import { coreMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { kibanaRequestFactory } from '@kbn/core-http-server-utils';
import { isExternalUiamCredential, markExternalUiamCredential } from '@kbn/core-security-server';
import type { MockedLogger } from '@kbn/logging-mocks';
import type { CancellationToken } from '@kbn/reporting-common';
import {
  ExportTypeUnavailableError,
  JOB_STATUS,
  KibanaShuttingDownError,
  QueueTimeoutError,
  RenderRequestRejectedError,
  RenderServiceSaturatedError,
  RenderServiceUnavailableError,
} from '@kbn/reporting-common';
import type { ReportDocument, TaskRunResult } from '@kbn/reporting-common/types';
import { createMockConfigSchema } from '@kbn/reporting-mocks-server';
import { ScheduleType, type ExportType, type ReportingConfigType } from '@kbn/reporting-server';
import type { RunContext } from '@kbn/task-manager-plugin/server';
import { TaskErrorSource } from '@kbn/task-manager-plugin/server';
import { getErrorSource, isUnrecoverableError } from '@kbn/task-manager-plugin/server/task_running';
import { errors } from '@kbn/screenshotting-plugin/common';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { notificationsMock } from '@kbn/notifications-plugin/server/mocks';
import { EventTracker } from '../../usage';
import { RunScheduledReportTask, SCHEDULED_REPORTING_EXECUTE_TYPE } from '.';
import type { ReportingCore } from '../..';
import { createMockReportingCore } from '../../test_helpers';
import type {
  FakeRawRequest,
  KibanaRequest,
  SavedObject,
  SavedObjectsClientContract,
} from '@kbn/core/server';
import { Frequency } from '@kbn/rrule';
import type { ReportingStore } from '../store';
import { IncompleteSearchError } from '../store/incomplete_search_error';
import { SavedReport } from '../store';
import type { ScheduledReportType } from '../../types';
import { EmailNotificationService } from '../../services/notifications/email_notification_service';
import { eventTrackerMock } from '../../usage/event_tracker.mock';
import { MAX_DELAY_SECONDS } from '../retry_on_error';
import { scheduledTaskStateSchemaByVersion } from './scheduled_task_state';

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
const mockEventTracker = eventTrackerMock.create();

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
jest.mock('../content_stream', () => ({
  getContentStream: (...args: unknown[]) => mockGetContentStream(...args),
  finishedWithNoPendingCallbacks: () => Promise.resolve(),
}));

jest.mock('../../services/notifications/email_notification_service');

const fakeRawRequest: FakeRawRequest = {
  headers: {
    authorization: `ApiKey skdjtq4u543yt3rhewrh`,
  },
};

const payload = {
  headers: '',
  title: 'Test Report',
  browserTimezone: '',
  objectType: 'test',
  version: '8.0.0',
};

const scheduledReport: SavedObject<ScheduledReportType> = {
  id: 'report-so-id',
  attributes: {
    createdAt: new Date().toISOString(),
    createdBy: 'test-user',
    enabled: true,
    jobType: 'test1',
    meta: { objectType: 'test' },
    migrationVersion: '8.0.0',
    payload: JSON.stringify(payload),
    schedule: {
      rrule: {
        freq: Frequency.DAILY,
        interval: 2,
        tzid: 'UTC',
        dtstart: '2025-06-04T00:00:00.000Z',
      },
    },
    title: 'Test Report',
    notification: {
      email: {
        to: ['test1@test.com'],
        bcc: ['test2@test.com'],
      },
    },
  },
  references: [],
  type: 'scheduled-report',
};

const savedReportData = {
  _id: '290357209345723095',
  _index: '.reporting-fantastic',
  _seq_no: 23,
  _primary_term: 354000,
  jobtype: 'test1',
  migration_version: '8.0.0',
  payload,
  created_at: new Date().toISOString(),
  created_by: 'test-user',
  meta: { objectType: 'test' },
  scheduled_report_id: 'report-so-id',
  status: JOB_STATUS.PROCESSING,
};

const savedReport = new SavedReport(savedReportData);

// The state schema is covered by its own test; its snapshot is long.
const withoutStateSchema = ({ stateSchemaByVersion, ...definition }: Record<string, unknown>) =>
  definition;

describe('Run Scheduled Report Task', () => {
  let mockReporting: ReportingCore;
  let configType: ReportingConfigType;
  let soClient: SavedObjectsClientContract;
  let reportStore: ReportingStore;
  const notifications = notificationsMock.createStart();
  let emailNotificationService: EmailNotificationService;
  let logger: MockedLogger;
  let notifyUsage: jest.Mock<any>;

  const runTaskFn = jest.fn().mockResolvedValue({ content_type: 'application/pdf' });
  beforeEach(async () => {
    configType = createMockConfigSchema();
    mockReporting = await createMockReportingCore(configType);

    soClient = await mockReporting.getInternalSoClient();

    notifyUsage = jest.fn();
    mockReporting.getExportTypesRegistry().register({
      id: 'test1',
      name: 'Test1',
      setup: jest.fn(),
      start: jest.fn(),
      createJob: () => new Promise(() => {}),
      shouldNotifyUsage: () => true,
      getFeatureUsageName: () => 'Reporting: pdf scheduled export',
      notifyUsage,
      runTask: runTaskFn,
      jobContentEncoding: 'base64',
      jobContentExtension: 'pdf',
      jobType: 'test1',
      validLicenses: [],
    } as unknown as ExportType);
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    mockGetContentStream.mockImplementation(() => mockStream);
    logger = loggingSystemMock.createLogger();
    soClient.get = jest.fn().mockImplementation(async () => {
      return scheduledReport;
    });
    reportStore = await mockReporting.getStore();
    reportStore.addReport = jest.fn().mockImplementation(async () => {
      return savedReport;
    });
    reportStore.setReportError = jest.fn(() =>
      Promise.resolve({
        _id: 'test',
        jobtype: 'noop',
        status: 'processing',
      } as unknown as estypes.UpdateUpdateWriteResponseBase<ReportDocument>)
    );
    reportStore.setReportFailed = jest.fn(() =>
      Promise.resolve({
        _id: 'test',
        jobtype: 'test1',
        status: 'processing',
      } as unknown as estypes.UpdateUpdateWriteResponseBase<ReportDocument>)
    );
    reportStore.setReportWarning = jest.fn();
    emailNotificationService = new EmailNotificationService({
      notifications,
    });
  });

  afterEach(() => {
    // some tests enable fake timers; restore real timers even if they fail mid-test
    jest.useRealTimers();
  });

  it('Instance setup', () => {
    const task = new RunScheduledReportTask({
      reporting: mockReporting,
      config: configType,
      logger,
    });
    expect(task.getStatus()).toBe('uninitialized');
    expect(withoutStateSchema(task.getTaskDefinition())).toMatchInlineSnapshot(`
      Object {
        "createTaskRunner": [Function],
        "maxConcurrency": 1,
        "timeout": "120s",
        "title": "Reporting: execute scheduled job",
        "type": "report:execute-scheduled",
      }
    `);
  });

  it('Uses number of attempts as a queueTimeout multiplier', async () => {
    configType = createMockConfigSchema({ capture: { maxAttempts: 3 } });
    mockReporting = await createMockReportingCore(configType);
    const task = new RunScheduledReportTask({
      reporting: mockReporting,
      config: configType,
      logger,
    });
    expect(task.getStatus()).toBe('uninitialized');
    expect(withoutStateSchema(task.getTaskDefinition())).toMatchInlineSnapshot(`
      Object {
        "createTaskRunner": [Function],
        "maxConcurrency": 1,
        "timeout": "360s",
        "title": "Reporting: execute scheduled job",
        "type": "report:execute-scheduled",
      }
    `);
  });

  it('Instance start', () => {
    const mockTaskManager = taskManagerMock.createStart();
    const task = new RunScheduledReportTask({
      reporting: mockReporting,
      config: configType,
      logger,
    });
    expect(task.init(mockTaskManager, emailNotificationService));
    expect(task.getStatus()).toBe('initialized');
  });

  it('create task runner', async () => {
    logger.info = jest.fn();
    logger.error = jest.fn();

    const task = new RunScheduledReportTask({
      reporting: mockReporting,
      config: configType,
      logger,
    });
    const taskDef = task.getTaskDefinition();
    const taskRunner = taskDef.createTaskRunner({
      taskInstance: {
        id: 'random-task-id',
        params: { id: 'cool-reporting-id', jobtype: 'test1' },
      },
    } as unknown as RunContext);
    expect(taskRunner).toHaveProperty('run');
    expect(taskRunner).toHaveProperty('cancel');
  });

  it('Max Concurrency is 0 if pollEnabled is false', () => {
    const queueConfig = {
      queue: { pollEnabled: false, timeout: 55000 },
    } as unknown as ReportingConfigType['queue'];

    const task = new RunScheduledReportTask({
      reporting: mockReporting,
      config: { ...configType, ...queueConfig },
      logger,
    });
    expect(task.getStatus()).toBe('uninitialized');
    expect(withoutStateSchema(task.getTaskDefinition())).toMatchInlineSnapshot(`
      Object {
        "createTaskRunner": [Function],
        "maxConcurrency": 0,
        "timeout": "55s",
        "title": "Reporting: execute scheduled job",
        "type": "report:execute-scheduled",
      }
    `);
  });

  it('schedules task with request', async () => {
    const task = new RunScheduledReportTask({
      reporting: mockReporting,
      config: configType,
      logger,
    });
    const mockTaskManager = taskManagerMock.createStart();
    await task.init(mockTaskManager, emailNotificationService);

    await task.scheduleTask(fakeRawRequest as unknown as KibanaRequest, {
      id: 'report-so-id',
      jobtype: 'test1',
      schedule: {
        rrule: { freq: Frequency.DAILY, interval: 2, tzid: 'UTC' },
      } as never,
    });

    expect(mockTaskManager.schedule).toHaveBeenCalledWith(
      {
        id: 'report-so-id',
        taskType: SCHEDULED_REPORTING_EXECUTE_TYPE,
        state: {},
        params: {
          id: 'report-so-id',
          spaceId: 'default',
          jobtype: 'test1',
        },
        schedule: {
          rrule: { freq: Frequency.DAILY, interval: 2, tzid: 'UTC' },
        },
      },
      { request: fakeRawRequest }
    );
  });

  it('uses authorization headers from task manager fake request', async () => {
    const runAt = new Date('2023-10-01T00:00:00Z');
    const task = new RunScheduledReportTask({
      reporting: mockReporting,
      config: configType,
      logger,
    });

    jest
      // @ts-expect-error TS compilation fails: this overrides a private method of the RunScheduledReportTask instance
      .spyOn(task, 'completeJob')
      .mockResolvedValueOnce({ _id: 'test', jobtype: 'test1', status: 'pending' } as never);
    const mockTaskManager = taskManagerMock.createStart();
    await task.init(mockTaskManager, emailNotificationService);

    const taskDef = task.getTaskDefinition();
    const taskRunner = taskDef.createTaskRunner({
      taskInstance: {
        id: 'report-so-id',
        runAt,
        params: {
          id: 'report-so-id',
          jobtype: 'test1',
          schedule: {
            rrule: { freq: Frequency.DAILY, interval: 2, tzid: 'UTC' },
          },
        },
      },
      fakeRequest: fakeRawRequest,
    } as unknown as RunContext);

    await taskRunner.run();

    expect(notifyUsage).toHaveBeenCalledWith('scheduled');

    expect(soClient.get).toHaveBeenCalledWith('scheduled_report', 'report-so-id', {
      namespace: 'default',
    });
    expect(reportStore.addReport).toHaveBeenCalledWith(
      expect.objectContaining({
        _id: expect.any(String),
        _index: '.kibana-reporting',
        jobtype: 'test1',
        created_at: expect.any(String),
        created_by: 'test-user',
        payload: {
          headers: '',
          title: expect.any(String),
          browserTimezone: '',
          objectType: 'test',
          version: '8.0.0',
          forceNow: expect.any(String),
        },
        meta: { objectType: 'test' },
        status: 'processing',
        attempts: 1,
        scheduled_report_id: 'report-so-id',
        kibana_name: 'kibana',
        kibana_id: 'instance-uuid',
        started_at: expect.any(String),
        space_id: 'default',
        timeout: 120000,
        max_attempts: 1,
        process_expiration: expect.any(String),
        migration_version: '7.14.0',
      })
    );
    expect(runTaskFn.mock.calls[0][0].request.headers).toEqual({
      authorization: 'ApiKey skdjtq4u543yt3rhewrh',
    });
  });

  it('re-marks the rebuilt request when the task manager fake request carries an external UIAM credential', async () => {
    const task = new RunScheduledReportTask({
      reporting: mockReporting,
      config: configType,
      logger,
    });
    jest
      // @ts-expect-error TS compilation fails: this overrides a private method of the RunScheduledReportTask instance
      .spyOn(task, 'completeJob')
      .mockResolvedValueOnce({ _id: 'test', jobtype: 'test1', status: 'pending' } as never);
    const mockTaskManager = taskManagerMock.createStart();
    await task.init(mockTaskManager, emailNotificationService);

    // The real thing Task Manager hands to the runner: a fake KibanaRequest whose
    // external-credential verdict is bound to the request object, not its headers.
    const markedRequestFromTask = kibanaRequestFactory(fakeRawRequest);
    markExternalUiamCredential(markedRequestFromTask);

    const taskDef = task.getTaskDefinition();
    const taskRunner = taskDef.createTaskRunner({
      taskInstance: {
        id: 'report-so-id',
        runAt: new Date('2023-10-01T00:00:00Z'),
        params: {
          id: 'report-so-id',
          jobtype: 'test1',
          schedule: {
            rrule: { freq: Frequency.DAILY, interval: 2, tzid: 'UTC' },
          },
        },
      },
      fakeRequest: markedRequestFromTask,
    } as unknown as RunContext);

    await taskRunner.run();

    const rebuiltRequest = runTaskFn.mock.calls[0][0].request;
    expect(rebuiltRequest).not.toBe(markedRequestFromTask);
    expect(rebuiltRequest.headers).toEqual({
      authorization: 'ApiKey skdjtq4u543yt3rhewrh',
    });
    expect(isExternalUiamCredential(rebuiltRequest)).toBe(true);
  });

  it('does not mark the rebuilt request when the task manager fake request is not marked', async () => {
    const task = new RunScheduledReportTask({
      reporting: mockReporting,
      config: configType,
      logger,
    });
    jest
      // @ts-expect-error TS compilation fails: this overrides a private method of the RunScheduledReportTask instance
      .spyOn(task, 'completeJob')
      .mockResolvedValueOnce({ _id: 'test', jobtype: 'test1', status: 'pending' } as never);
    const mockTaskManager = taskManagerMock.createStart();
    await task.init(mockTaskManager, emailNotificationService);

    const unmarkedRequestFromTask = kibanaRequestFactory(fakeRawRequest);

    const taskDef = task.getTaskDefinition();
    const taskRunner = taskDef.createTaskRunner({
      taskInstance: {
        id: 'report-so-id',
        runAt: new Date('2023-10-01T00:00:00Z'),
        params: {
          id: 'report-so-id',
          jobtype: 'test1',
          schedule: {
            rrule: { freq: Frequency.DAILY, interval: 2, tzid: 'UTC' },
          },
        },
      },
      fakeRequest: unmarkedRequestFromTask,
    } as unknown as RunContext);

    await taskRunner.run();

    expect(isExternalUiamCredential(runTaskFn.mock.calls[0][0].request)).toBe(false);
  });

  it('sends telemetry event when job is claimed', async () => {
    const store = await mockReporting.getStore();
    store.addReport = jest.fn().mockImplementation(
      (report) =>
        new SavedReport({
          ...report,
          _id: 'test',
          _index: '.reporting-foo-index-234',
          _seq_no: 1,
          _primary_term: 1,
          jobtype: 'test1',
          payload: { objectType: 'dashboard' },
        })
    );

    mockReporting.getEventTracker = jest.fn().mockReturnValue(mockEventTracker);
    const task = new RunScheduledReportTask({
      reporting: mockReporting,
      config: configType,
      logger,
    });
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
        runAt: new Date(),
        params: { index: 'cool-reporting-index', id: 'test1', jobtype: 'test1', payload: {} },
      },
      fakeRequest: fakeRawRequest,
    } as unknown as RunContext);

    await taskRunner.run();

    expect(notifyUsage).toHaveBeenCalledWith('scheduled');
    expect(mockReporting.getEventTracker).toHaveBeenCalledWith('test', 'test1', 'dashboard');
    expect(mockEventTracker.claimJob).toHaveBeenCalledWith({
      timeSinceCreation: expect.any(Number),
      scheduleType: 'scheduled',
      scheduledTaskId: 'report-so-id',
    });
  });

  it('throws if no fake request from task', async () => {
    const task = new RunScheduledReportTask({
      reporting: mockReporting,
      config: configType,
      logger,
    });

    const mockTaskManager = taskManagerMock.createStart();
    await task.init(mockTaskManager, emailNotificationService);

    const taskDef = task.getTaskDefinition();
    const taskRunner = taskDef.createTaskRunner({
      taskInstance: {
        id: 'report-so-id',
        runAt: new Date('2023-10-01T00:00:00Z'),
        params: {
          id: 'report-so-id',
          jobtype: 'test1',
          schedule: {
            rrule: { freq: Frequency.DAILY, interval: 2, tzid: 'UTC' },
          },
        },
      },
      fakeRequest: undefined,
    } as unknown as RunContext);

    await expect(taskRunner.run()).rejects.toThrowErrorMatchingInlineSnapshot(
      `"ReportingError(code: missing_authentication_header_error)"`
    );

    expect(notifyUsage).not.toHaveBeenCalledWith();
    expect(soClient.get).toHaveBeenCalled();
    expect(reportStore.addReport).toHaveBeenCalled();

    expect(reportStore.setReportFailed).toHaveBeenCalledWith(
      expect.objectContaining({
        _id: '290357209345723095',
      }),
      expect.objectContaining({
        error: expect.objectContaining({
          message: `ReportingError(code: missing_authentication_header_error)`,
        }),
      })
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
      getFeatureUsageName: () => 'Reporting: pdf scheduled export',
      notifyUsage: jest.fn(),
      jobContentExtension: 'pdf',
      jobType: 'noop',
      validLicenses: [],
    } as unknown as ExportType);
    const task = new RunScheduledReportTask({
      reporting: mockReporting,
      config: configType,
      logger,
    });

    jest
      // @ts-expect-error TS compilation fails: this overrides a private method of the RunScheduledReportTask instance
      .spyOn(task, 'prepareJob')
      .mockResolvedValueOnce({
        isLastAttempt: false,
        jobId: '290357209345723095',
        report: { _id: '290357209345723095', jobtype: 'noop' },
        task: {
          id: '290357209345723095',
          index: '.reporting-fantastic',
          jobtype: 'noop',
          payload,
        },
      } as never);

    jest
      // @ts-expect-error TS compilation fails: this overrides a protected method of the RunSingleReportTask instance
      .spyOn(task, 'getEventTracker')
      // @ts-ignore
      .mockReturnValue(new EventTracker(coreSetupMock.analytics, 'jobId', 'exportTypeId', 'appId'));

    const mockTaskManager = taskManagerMock.createStart();
    await task.init(mockTaskManager, emailNotificationService);

    const taskDef = task.getTaskDefinition();
    const taskRunner = taskDef.createTaskRunner({
      taskInstance: {
        id: 'report-so-id',
        params: {
          id: 'report-so-id',
          jobtype: 'test1',
          schedule: {
            rrule: { freq: Frequency.DAILY, interval: 2, tzid: 'UTC' },
          },
        },
      },
      fakeRequest: fakeRawRequest,
    } as unknown as RunContext);

    const taskPromise = taskRunner.run();
    setImmediate(() => {
      mockReporting.pluginStop();
    });
    await taskPromise.catch(() => {});

    expect(reportStore.setReportFailed).toHaveBeenCalledWith(
      expect.objectContaining({
        _id: '290357209345723095',
      }),
      expect.objectContaining({
        error: expect.objectContaining({
          message: `ReportingError(code: ${new KibanaShuttingDownError().code})`,
        }),
      })
    );
  });

  it('catches stream error during performJob and rejects the operation', async () => {
    const streamFailRunTaskFn = jest.fn().mockImplementation((opts: { stream: StreamMock }) => {
      const { stream } = opts;
      setImmediate(() => stream.fail());
      return new Promise(() => {}); // never resolve so the stream error throws
    });
    mockReporting.getExportTypesRegistry().register({
      id: 'noop',
      name: 'Noop',
      setup: jest.fn(),
      start: jest.fn(),
      createJob: () => new Promise(() => {}),
      runTask: streamFailRunTaskFn,
      shouldNotifyUsage: () => true,
      getFeatureUsageName: () => 'Reporting: pdf scheduled export',
      notifyUsage: jest.fn(),
      jobContentExtension: 'pdf',
      jobType: 'noop',
      validLicenses: [],
    } as unknown as ExportType);
    const store = await mockReporting.getStore();
    store.setReportError = jest.fn(() =>
      Promise.resolve({
        _id: 'test',
        jobtype: 'noop',
        status: 'processing',
      } as unknown as estypes.UpdateUpdateWriteResponseBase<ReportDocument>)
    );

    store.setReportFailed = jest.fn();
    logger.error = jest.fn();
    mockReporting.getEventTracker = jest.fn().mockReturnValue(mockEventTracker);

    const task = new RunScheduledReportTask({
      reporting: mockReporting,
      config: configType,
      logger,
    });

    jest
      // @ts-expect-error TS compilation fails: this overrides a private method of the RunScheduledReportTask instance
      .spyOn(task, 'prepareJob')
      .mockResolvedValueOnce({
        isLastAttempt: false,
        jobId: '290357209345723095',
        report: { _id: '290357209345723095', jobtype: 'noop' },
        task: {
          id: '290357209345723095',
          index: '.reporting-fantastic',
          jobtype: 'noop',
          payload,
        },
      } as never);

    jest
      // @ts-expect-error TS compilation fails: this overrides a protected method of the RunSingleReportTask instance
      .spyOn(task, 'getEventTracker')
      // @ts-ignore
      .mockReturnValue(new EventTracker(coreSetupMock.analytics, 'jobId', 'exportTypeId', 'appId'));

    const mockTaskManager = taskManagerMock.createStart();
    await task.init(mockTaskManager, emailNotificationService);

    const taskDef = task.getTaskDefinition();
    const taskRunner = taskDef.createTaskRunner({
      taskInstance: {
        id: 'report-so-id',
        params: {
          id: 'report-so-id',
          jobtype: 'noop',
          schedule: {
            rrule: { freq: Frequency.DAILY, interval: 2, tzid: 'UTC' },
          },
        },
      },
      fakeRequest: fakeRawRequest,
    } as unknown as RunContext);

    await taskRunner.run().catch(() => {});

    expect(reportStore.setReportFailed).toHaveBeenCalledWith(
      expect.objectContaining({
        _id: '290357209345723095',
      }),
      expect.objectContaining({
        error: expect.objectContaining({
          message: 'Stream failed',
        }),
      })
    );
  });

  it('updates report with error message and failed status if error occurs during task run', async () => {
    const runAt = new Date('2023-10-01T00:00:00Z');

    const runThisTaskFn = jest.fn().mockImplementation(() => {
      throw new Error('failure generating report');
    });
    mockReporting.getExportTypesRegistry().register({
      id: 'test2',
      name: 'Test2',
      setup: jest.fn(),
      start: jest.fn(),
      createJob: () => new Promise(() => {}),
      runTask: runThisTaskFn,
      shouldNotifyUsage: () => true,
      getFeatureUsageName: () => 'Reporting: test2 scheduled export',
      notifyUsage: jest.fn(),
      jobContentEncoding: 'base64',
      jobType: 'test2',
      validLicenses: [],
    } as unknown as ExportType);
    const store = await mockReporting.getStore();
    const thisSavedReport = new SavedReport({ ...savedReportData, jobtype: 'test2' });
    store.addReport = jest.fn().mockImplementation(async () => thisSavedReport);
    store.setReportFailed = jest.fn(() =>
      Promise.resolve({
        _id: 'test',
        jobtype: 'test1',
        status: 'processing',
      } as unknown as estypes.UpdateUpdateWriteResponseBase<ReportDocument>)
    );
    store.setReportError = jest.fn();

    const task = new RunScheduledReportTask({
      reporting: mockReporting,
      config: configType,
      logger,
    });

    const mockTaskManager = taskManagerMock.createStart();
    await task.init(mockTaskManager, emailNotificationService);

    const taskDef = task.getTaskDefinition();
    const taskRunner = taskDef.createTaskRunner({
      taskInstance: {
        id: 'report-so-id',
        runAt,
        params: {
          id: 'report-so-id',
          jobtype: 'test2',
          schedule: {
            rrule: { freq: Frequency.DAILY, interval: 2, tzid: 'UTC' },
          },
        },
      },
      fakeRequest: fakeRawRequest,
    } as unknown as RunContext);

    await expect(() => taskRunner.run()).rejects.toThrow('failure generating report');

    expect(logger.error).toHaveBeenCalledWith(
      new Error(
        `Saving execution error for test2 job 290357209345723095: Error: failure generating report`
      ),
      { tags: [thisSavedReport._id] }
    );
    expect(store.setReportError).not.toHaveBeenCalled();
    expect(store.setReportFailed).toHaveBeenCalledWith(thisSavedReport, {
      output: {
        content: `ReportingError(code: unknown_error) \"failure generating report\"`,
        content_type: null,
        error_code: 'unknown_error',
        size: 63,
        warnings: [`ReportingError(code: unknown_error) \"failure generating report\"`],
      },
      completed_at: expect.any(String),
      error: expect.objectContaining({ name: 'Error', message: 'failure generating report' }),
    });
  });

  describe('page-render-service retries', () => {
    // The top of the current hour: the next occurrence is never computed in the past.
    const occurrence = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000);
    const schedule = { rrule: { freq: Frequency.HOURLY, interval: 1, tzid: 'UTC' } };
    let runTask: jest.Mock;
    let store: ReportingStore;
    let thisSavedReport: SavedReport;

    beforeEach(() => {
      // Half a minute into the occurrence: a resumed run is within the 10 minutes it may wait.
      jest.spyOn(Date, 'now').mockReturnValue(occurrence.getTime() + 30_000);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    const registerExportType = async () => {
      mockReporting.getExportTypesRegistry().register({
        id: 'test2',
        name: 'Test2',
        setup: jest.fn(),
        start: jest.fn(),
        createJob: () => new Promise(() => {}),
        runTask,
        shouldNotifyUsage: () => true,
        getFeatureUsageName: () => 'Reporting: test2 scheduled export',
        notifyUsage: jest.fn(),
        jobContentEncoding: 'base64',
        jobType: 'test2',
        validLicenses: [],
      } as unknown as ExportType);
      store = await mockReporting.getStore();
      thisSavedReport = new SavedReport({
        ...savedReportData,
        jobtype: 'test2',
        created_at: occurrence.toISOString(),
      });
      store.addReport = jest.fn().mockImplementation(async () => thisSavedReport);
      store.findReportFromTask = jest.fn().mockImplementation(async () => thisSavedReport);
      store.setReportClaimed = jest.fn().mockResolvedValue({ _seq_no: 1, _primary_term: 1 });
      store.setReportFailed = jest.fn().mockResolvedValue({});
      store.setReportError = jest.fn();
    };

    /** The state an earlier run of the occurrence left, for a task that runs next at `resumeAt`. */
    const pendingState = (overrides: Record<string, unknown> = {}) => ({
      queued: true,
      reportId: thisSavedReport._id,
      reportIndex: thisSavedReport._index,
      occurrenceRunAt: occurrence.getTime(),
      resumeAt: occurrence.getTime(),
      firstRunAt: occurrence.getTime() + 5_000,
      ...overrides,
    });

    const createRunner = async (taskInstance: Record<string, unknown>) => {
      const task = new RunScheduledReportTask({
        reporting: mockReporting,
        config: configType,
        logger,
      });
      jest
        // @ts-expect-error TS compilation fails: this overrides a private method of the task
        .spyOn(task, 'completeJob')
        .mockResolvedValue(thisSavedReport as never);
      await task.init(taskManagerMock.createStart(), emailNotificationService);
      return task.getTaskDefinition().createTaskRunner({
        taskInstance: {
          id: 'report-so-id',
          runAt: occurrence,
          attempts: 1,
          schedule,
          params: { id: 'report-so-id', jobtype: 'test2' },
          ...taskInstance,
        },
        fakeRequest: fakeRawRequest,
      } as unknown as RunContext);
    };

    it('hands back to Task Manager with the occurrence in the task state when page-render-service is busy', async () => {
      runTask = jest.fn().mockRejectedValue(new RenderServiceSaturatedError('busy'));
      await registerExportType();

      const result = await (await createRunner({ state: {} })).run();

      expect(runTask.mock.calls[0][0].taskInstanceFields.canHandBack).toBe(true);
      // Keeps its place in the queue.
      expect(result).toEqual({
        runAt: occurrence,
        state: expect.objectContaining({
          queued: true,
          reportId: thisSavedReport._id,
          reportIndex: thisSavedReport._index,
          occurrenceRunAt: occurrence.getTime(),
          resumeAt: occurrence.getTime(),
          firstRunAt: occurrence.getTime() + 30_000,
        }),
      });
      expect(store.setReportFailed).not.toHaveBeenCalled();
      expect(store.setReportError).not.toHaveBeenCalled();
    });

    it('resumes the report of the occurrence instead of creating another', async () => {
      runTask = jest.fn().mockResolvedValue({ content_type: 'application/pdf', metrics: {} });
      await registerExportType();
      // A reschedule moved the task's runAt away from the occurrence.
      const laterRunAt = new Date(occurrence.getTime() + 15_000);

      await (
        await createRunner({
          runAt: laterRunAt,
          attempts: 1,
          state: pendingState({ resumeAt: laterRunAt.getTime() }),
        })
      ).run();

      expect(store.addReport).not.toHaveBeenCalled();
      expect(store.findReportFromTask).toHaveBeenCalledWith({
        id: thisSavedReport._id,
        index: thisSavedReport._index,
      });
      // It was only queuing, so the claim is not a new attempt.
      expect(store.setReportClaimed).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ attempts: thisSavedReport.attempts })
      );
    });

    it('fails an occurrence that is 55 minutes old and does not skip the next one of an hourly schedule', async () => {
      runTask = jest.fn();
      await registerExportType();
      jest.spyOn(Date, 'now').mockReturnValue(occurrence.getTime() + 55 * 60_000);

      const result = await (await createRunner({ state: pendingState() })).run();

      expect(store.setReportFailed).toHaveBeenCalledWith(
        thisSavedReport,
        expect.objectContaining({
          output: expect.objectContaining({ error_code: 'queue_timeout_error' }),
        })
      );
      expect(store.addReport).not.toHaveBeenCalled();
      expect(runTask).not.toHaveBeenCalled();
      expect(result).toEqual({
        state: {},
        runAt: new Date(occurrence.getTime() + 3_600_000),
        taskRunError: expect.any(QueueTimeoutError),
      });
    });

    it('resumes an occurrence that is less than 55 minutes old, however long since its last run', async () => {
      runTask = jest.fn().mockResolvedValue({ content_type: 'application/pdf', metrics: {} });
      await registerExportType();
      jest.spyOn(Date, 'now').mockReturnValue(occurrence.getTime() + 54 * 60_000);

      await (await createRunner({ state: pendingState() })).run();

      expect(runTask).toHaveBeenCalledTimes(1);
      expect(store.addReport).not.toHaveBeenCalled();
      expect(store.setReportFailed).not.toHaveBeenCalled();
    });

    describe.each([JOB_STATUS.COMPLETED, JOB_STATUS.WARNINGS, JOB_STATUS.FAILED])(
      'a pending report that is already %s',
      (status) => {
        beforeEach(async () => {
          runTask = jest.fn().mockResolvedValue({ content_type: 'application/pdf', metrics: {} });
          await registerExportType();
          store.findReportFromTask = jest
            .fn()
            .mockResolvedValue(new SavedReport({ ...savedReportData, status }));
          (emailNotificationService.notify as jest.Mock).mockClear();
        });

        it.each([1, 11, 61])(
          'is not created or sent again by a run %d minutes into the occurrence',
          async (minutes) => {
            jest.spyOn(Date, 'now').mockReturnValue(occurrence.getTime() + minutes * 60_000);

            const result = await (await createRunner({ state: pendingState() })).run();

            expect(store.addReport).not.toHaveBeenCalled();
            expect(store.setReportFailed).not.toHaveBeenCalled();
            expect(runTask).not.toHaveBeenCalled();
            expect(emailNotificationService.notify).not.toHaveBeenCalled();
            // The schedule survives and advances.
            expect(result).toEqual({
              state: {},
              runAt: new Date(occurrence.getTime() + (minutes > 60 ? 2 : 1) * 3_600_000),
            });
          }
        );
      }
    );

    describe('state left by an earlier occurrence', () => {
      const previous = () => {
        const previousRunAt = occurrence.getTime() - 3_600_000;
        return pendingState({
          reportId: 'previous',
          occurrenceRunAt: previousRunAt,
          resumeAt: previousRunAt,
          firstRunAt: previousRunAt,
        });
      };

      beforeEach(async () => {
        runTask = jest.fn().mockResolvedValue({ content_type: 'application/pdf', metrics: {} });
        await registerExportType();
        (emailNotificationService.notify as jest.Mock).mockClear();
      });

      it('does not change the time of the next report', async () => {
        await (await createRunner({ state: previous() })).run();

        const created = (store.addReport as jest.Mock).mock.calls[0][0];
        expect(created.created_at).toBe(occurrence.toISOString());
        expect(created.payload.forceNow).toBe(occurrence.toISOString());
        expect(created.payload.title).toContain(occurrence.toISOString());
        expect(emailNotificationService.notify).toHaveBeenCalledWith(
          expect.objectContaining({ filename: expect.stringContaining(occurrence.toISOString()) })
        );
        // Nor does the new report inherit the old one's wait.
        expect(runTask.mock.calls[0][0].taskInstanceFields.report.firstRunAt).toEqual(
          new Date(occurrence.getTime() + 30_000)
        );
      });

      it('fails the earlier report if it was still pending, for instance after a schedule edit', async () => {
        await (await createRunner({ state: previous() })).run();

        expect(store.findReportFromTask).toHaveBeenCalledWith(
          expect.objectContaining({ id: 'previous' })
        );
        expect(store.setReportFailed).toHaveBeenCalledTimes(1);
      });
    });

    describe('when the pending report can not be claimed', () => {
      beforeEach(async () => {
        runTask = jest.fn().mockResolvedValue({ content_type: 'application/pdf', metrics: {} });
        await registerExportType();
      });

      it.each([
        ['reading the report', 503],
        ['another write to the report', 409],
      ])('tries again shortly after %s fails with %d', async (_, statusCode) => {
        const findReport = store.findReportFromTask;
        store.findReportFromTask = jest
          .fn()
          .mockRejectedValue(Object.assign(new Error('es'), { meta: { statusCode } }));

        const result = (await (await createRunner({ state: pendingState() })).run()) as {
          runAt: Date;
          state: Record<string, unknown>;
        };

        const retryAt = occurrence.getTime() + 40_000;
        expect(result).toEqual({
          runAt: new Date(retryAt),
          state: pendingState({
            resumeAt: retryAt,
            nextRunAt: occurrence.getTime() + 3_600_000,
          }),
          taskRunError: expect.any(Error),
        });
        expect(store.addReport).not.toHaveBeenCalled();

        // The next run recognizes the occurrence and finishes it.
        store.findReportFromTask = findReport;
        await (await createRunner({ runAt: result.runAt, state: result.state })).run();
        expect(runTask).toHaveBeenCalledTimes(1);
        expect(store.addReport).not.toHaveBeenCalled();
      });

      it('tries again when the schedule itself can not be read', async () => {
        soClient.get = jest.fn().mockRejectedValue(new Error('es'));

        const result = await (await createRunner({ state: pendingState() })).run();

        expect(result).toMatchObject({ state: { reportId: thisSavedReport._id } });
      });

      it('creates the report of the same occurrence when the pending one is gone', async () => {
        store.findReportFromTask = jest
          .fn()
          .mockRejectedValue(Object.assign(new Error('gone'), { meta: { statusCode: 404 } }));
        const runAt = new Date(occurrence.getTime() + 15_000);

        await (
          await createRunner({ runAt, state: pendingState({ resumeAt: runAt.getTime() }) })
        ).run();

        expect((store.addReport as jest.Mock).mock.calls[0][0].created_at).toBe(
          occurrence.toISOString()
        );
      });

      it('fails a report that has no attempts left instead of trying again', async () => {
        thisSavedReport = new SavedReport({
          ...thisSavedReport,
          status: JOB_STATUS.PROCESSING,
          attempts: 99,
          process_expiration: undefined,
        });

        const result = await (await createRunner({ state: pendingState({ queued: false }) })).run();

        expect(store.setReportFailed).toHaveBeenCalledTimes(1);
        expect(result).toEqual({
          state: {},
          runAt: new Date(occurrence.getTime() + 3_600_000),
          taskRunError: expect.any(Error),
        });
      });
    });

    describe('when the final failure can not be saved', () => {
      const unavailable = () => new EsErrors.ConnectionError('es');
      interface RetryResult {
        runAt: Date;
        state: Record<string, unknown>;
      }

      beforeEach(async () => {
        runTask = jest.fn().mockRejectedValue(new RenderRequestRejectedError('rejected'));
        await registerExportType();
      });

      it('saves it on the next run, with the original error and without rendering again', async () => {
        store.setReportFailed = jest
          .fn()
          .mockRejectedValueOnce(unavailable())
          .mockResolvedValue({});

        const result = (await (await createRunner({ state: {} })).run()) as RetryResult;

        const retryAt = occurrence.getTime() + 40_000;
        expect(result).toEqual({
          runAt: new Date(retryAt),
          state: expect.objectContaining({
            reportId: thisSavedReport._id,
            occurrenceRunAt: occurrence.getTime(),
            resumeAt: retryAt,
            unsavedFailure: expect.objectContaining({ details: 'rejected' }),
          }),
          taskRunError: expect.any(Error),
        });
        expect(() =>
          scheduledTaskStateSchemaByVersion[1].schema.validate(result.state)
        ).not.toThrow();

        const next = await (await createRunner({ runAt: result.runAt, state: result.state })).run();

        expect(runTask).toHaveBeenCalledTimes(1);
        expect(store.setReportFailed).toHaveBeenCalledTimes(2);
        const [[, first], [, second]] = (store.setReportFailed as jest.Mock).mock.calls;
        expect(second.output).toEqual(first.output);
        expect(next).toEqual({
          state: {},
          runAt: new Date(occurrence.getTime() + 3_600_000),
          taskRunError: expect.any(Error),
        });
      });

      it('keeps an occurrence that is 55 minutes old', async () => {
        store.setReportFailed = jest.fn().mockRejectedValue(unavailable());
        jest.spyOn(Date, 'now').mockReturnValue(occurrence.getTime() + 55 * 60_000);

        const result = await (await createRunner({ state: pendingState() })).run();

        expect(result).toMatchObject({
          runAt: new Date(occurrence.getTime() + 55 * 60_000 + 10_000),
          state: {
            reportId: thisSavedReport._id,
            unsavedFailure: { code: 'queue_timeout_error' },
          },
        });
        expect(runTask).not.toHaveBeenCalled();
      });

      it.each([
        ['that is 55 minutes old', 55, {}],
        [
          'that failed before',
          20,
          { unsavedFailure: { code: 'unknown_error', failedAt: occurrence.getTime() } },
        ],
      ])('fails a report %s when the schedule can not be read', async (_, minutes, state) => {
        soClient.get = jest.fn().mockRejectedValue(unavailable());
        jest.spyOn(Date, 'now').mockReturnValue(occurrence.getTime() + minutes * 60_000);

        const result = await (await createRunner({ state: pendingState(state) })).run();

        expect(store.setReportFailed).toHaveBeenCalledTimes(1);
        expect(result).toEqual({
          state: {},
          runAt: new Date(occurrence.getTime() + 3_600_000),
          taskRunError: expect.any(Error),
        });
      });

      it('saves an ordinary failure of a first run on the next run', async () => {
        runTask.mockReset().mockRejectedValue(new Error('stream failure'));
        store.setReportFailed = jest
          .fn()
          .mockRejectedValueOnce(unavailable())
          .mockResolvedValue({});

        const result = (await (await createRunner({ state: {} })).run()) as RetryResult;
        expect(result.state).toMatchObject({ unsavedFailure: { details: 'stream failure' } });

        await (await createRunner({ ...result })).run();
        expect(runTask).toHaveBeenCalledTimes(1);
        expect(store.setReportFailed).toHaveBeenCalledTimes(2);
      });

      it('gives up after 5 minutes and waits for the next occurrence', async () => {
        store.setReportFailed = jest.fn().mockRejectedValue(unavailable());
        const failedAt = occurrence.getTime() + 30_000 - 5 * 60_000;

        const result = await (
          await createRunner({
            state: pendingState({ unsavedFailure: { code: 'unknown_error', failedAt } }),
          })
        ).run();

        expect(result).toEqual({
          state: {},
          runAt: new Date(occurrence.getTime() + 3_600_000),
          // The report is still processing, so the run must not count as a success.
          taskRunError: expect.any(Error),
        });
      });

      it('returns the occurrence after the new one when the schedule can not be read for 55 minutes', async () => {
        soClient.get = jest.fn().mockRejectedValue(unavailable());
        const now = occurrence.getTime() + 55 * 60_000;
        jest.spyOn(Date, 'now').mockReturnValue(now);

        const result = await (
          await createRunner({
            state: pendingState({
              reportId: 'previous',
              occurrenceRunAt: occurrence.getTime() - 3_600_000,
              dueRunAt: occurrence.getTime(),
              unsavedFailure: { code: 'unknown_error', failedAt: now - 5 * 60_000 },
              nextRunAt: occurrence.getTime() + 3_600_000,
            }),
          })
        ).run();

        expect(result).toMatchObject({
          state: {},
          runAt: new Date(occurrence.getTime() + 3_600_000),
        });
      });

      it('does not touch a report that finished in the meantime', async () => {
        thisSavedReport = new SavedReport({ ...thisSavedReport, status: JOB_STATUS.COMPLETED });

        await (
          await createRunner({
            state: pendingState({
              unsavedFailure: { code: 'unknown_error', failedAt: occurrence.getTime() },
            }),
          })
        ).run();

        expect(store.setReportFailed).not.toHaveBeenCalled();
        expect(runTask).not.toHaveBeenCalled();
      });

      it('does not skip the next occurrence when saving it runs past that', async () => {
        store.setReportFailed = jest
          .fn()
          .mockRejectedValueOnce(unavailable())
          .mockResolvedValue({});
        jest.spyOn(Date, 'now').mockReturnValue(occurrence.getTime() + 55 * 60_000);
        const result = (await (await createRunner({ state: pendingState() })).run()) as RetryResult;

        jest.spyOn(Date, 'now').mockReturnValue(occurrence.getTime() + 61 * 60_000);
        const next = await (await createRunner({ ...result })).run();

        expect(next).toMatchObject({
          state: {},
          runAt: new Date(occurrence.getTime() + 3_600_000),
        });
      });

      it('keeps the new occurrence while the report of an earlier one can not be failed', async () => {
        runTask.mockReset().mockResolvedValue({ content_type: 'application/pdf', metrics: {} });
        store.setReportFailed = jest
          .fn()
          .mockRejectedValueOnce(unavailable())
          .mockResolvedValue({});
        const previousRunAt = occurrence.getTime() - 3_600_000;
        const state = pendingState({
          reportId: 'previous',
          occurrenceRunAt: previousRunAt,
          resumeAt: previousRunAt,
        });

        const result = (await (await createRunner({ state })).run()) as RetryResult;

        const retryAt = occurrence.getTime() + 40_000;
        expect(result).toEqual({
          runAt: new Date(retryAt),
          state: {
            ...state,
            resumeAt: retryAt,
            dueRunAt: occurrence.getTime(),
            nextRunAt: occurrence.getTime() + 3_600_000,
          },
          taskRunError: expect.any(Error),
        });
        expect(store.addReport).not.toHaveBeenCalled();
        expect(() =>
          scheduledTaskStateSchemaByVersion[1].schema.validate(result.state)
        ).not.toThrow();

        const next = await (await createRunner({ ...result })).run();

        expect(store.findReportFromTask).toHaveBeenLastCalledWith(
          expect.objectContaining({ id: 'previous' })
        );
        expect((store.addReport as jest.Mock).mock.calls[0][0].created_at).toBe(
          occurrence.toISOString()
        );
        expect(next).toEqual({ state: {}, runAt: new Date(occurrence.getTime() + 3_600_000) });
      });
    });

    it.each([
      ['an ordinary failure', new Error('stream failure'), TaskErrorSource.FRAMEWORK],
      ['a disabled export type', new ExportTypeUnavailableError('off'), TaskErrorSource.USER],
    ])(
      'keeps the time of the schedule when a rescheduled run ends with %s',
      async (_, error, source) => {
        runTask = jest.fn().mockRejectedValue(error);
        await registerExportType();
        const runAt = new Date(occurrence.getTime() + 15_000);

        const result = (await (
          await createRunner({ runAt, state: pendingState({ resumeAt: runAt.getTime() }) })
        ).run()) as { taskRunError: Error };

        expect(store.setReportFailed).toHaveBeenCalledTimes(1);
        expect(result).toEqual({
          state: {},
          runAt: new Date(occurrence.getTime() + 3_600_000),
          taskRunError: expect.any(Error),
        });
        expect(getErrorSource(result.taskRunError)).toBe(source);
      }
    );

    describe('when Kibana shuts down during the run', () => {
      beforeEach(async () => {
        runTask = jest.fn().mockRejectedValue(new KibanaShuttingDownError());
        await registerExportType();
      });

      it('hands back a report rendered by page-render-service', async () => {
        jest
          // @ts-expect-error TS compilation fails: this overrides a protected method of the task
          .spyOn(RunScheduledReportTask.prototype, 'isRenderedByService')
          .mockResolvedValue(true as never);

        const result = await (await createRunner({ state: pendingState() })).run();

        expect(result).toEqual({
          runAt: occurrence,
          state: pendingState({ nextRunAt: occurrence.getTime() + 3_600_000 }),
        });
        expect(store.setReportFailed).not.toHaveBeenCalled();
      });

      it('fails any other report, as before', async () => {
        await expect((await createRunner({ state: {} })).run()).rejects.toBeInstanceOf(
          KibanaShuttingDownError
        );
        expect(store.setReportFailed).toHaveBeenCalledTimes(1);
      });
    });

    it('fails the report and keeps the schedule when the render can not be recovered', async () => {
      runTask = jest.fn().mockRejectedValue(new RenderRequestRejectedError('rejected'));
      await registerExportType();

      const result = await (await createRunner({ state: {} })).run();

      // Returning normally leaves the schedule in place; an unrecoverable error would delete it.
      expect(result).toEqual({ state: {}, taskRunError: expect.any(Error) });
      expect(store.setReportFailed).toHaveBeenCalledWith(
        thisSavedReport,
        expect.objectContaining({ output: expect.anything() })
      );
    });

    it('keeps the age and the first run of the report across runs', async () => {
      runTask = jest.fn().mockResolvedValue({ content_type: 'application/pdf', metrics: {} });
      await registerExportType();

      await (
        await createRunner({
          runAt: new Date(occurrence.getTime() + 9 * 60_000),
          state: pendingState({
            waitingSince: occurrence.getTime() + 60_000,
            resumeAt: occurrence.getTime() + 9 * 60_000,
          }),
        })
      ).run();

      const { report } = runTask.mock.calls[0][0].taskInstanceFields;
      expect(report.createdAt).toEqual(occurrence);
      expect(report.firstRunAt).toEqual(new Date(occurrence.getTime() + 5_000));
      expect(report.waitingSince).toEqual(new Date(occurrence.getTime() + 60_000));
    });

    it('sends the email once, after the run that completes the report, with the occurrence filename', async () => {
      runTask = jest
        .fn()
        .mockRejectedValueOnce(new RenderServiceUnavailableError('down'))
        .mockResolvedValue({ content_type: 'application/pdf', metrics: {} });
      await registerExportType();
      (emailNotificationService.notify as jest.Mock).mockClear();

      const rescheduled = (await (await createRunner({ state: {} })).run()) as {
        runAt: Date;
        state: Record<string, unknown>;
      };
      // The reschedule moved the task's runAt off the occurrence.
      expect(rescheduled.runAt).not.toEqual(occurrence);
      expect(emailNotificationService.notify).not.toHaveBeenCalled();

      await (await createRunner({ runAt: rescheduled.runAt, state: rescheduled.state })).run();

      expect(emailNotificationService.notify).toHaveBeenCalledTimes(1);
      expect(emailNotificationService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          filename: expect.stringContaining(occurrence.toISOString()),
        })
      );
    });

    it('keeps handling a failure that is not from page-render-service as before', async () => {
      configType = createMockConfigSchema({ capture: { maxAttempts: 2 } });
      mockReporting = await createMockReportingCore(configType);
      runTask = jest.fn().mockRejectedValue(new Error('csv failure'));
      await registerExportType();

      await expect((await createRunner({ state: {} })).run()).rejects.toThrow('csv failure');

      // Retried within the run, then failed for good without handing back or deleting anything.
      expect(runTask).toHaveBeenCalledTimes(2);
      expect(store.setReportFailed).toHaveBeenCalled();
    });

    it('does not skip an occurrence that comes due while the report waits', async () => {
      runTask = jest
        .fn()
        .mockRejectedValueOnce(new RenderServiceSaturatedError('busy'))
        .mockRejectedValueOnce(new RenderServiceUnavailableError('down'))
        .mockResolvedValue({ content_type: 'application/pdf', metrics: {} });
      await registerExportType();
      let result: Record<string, unknown> = { runAt: occurrence, state: {} };

      for (const minutes of [52, 53, 54]) {
        jest.spyOn(Date, 'now').mockReturnValue(occurrence.getTime() + minutes * 60_000);
        if (minutes === 54) {
          runTask.mockImplementationOnce(async () => {
            jest.spyOn(Date, 'now').mockReturnValue(occurrence.getTime() + 61 * 60_000);
            return { content_type: 'application/pdf', metrics: {} };
          });
        }
        result = (await (await createRunner({ ...result })).run()) as typeof result;
      }

      expect(store.addReport).toHaveBeenCalledTimes(1);
      expect(result).toEqual({ state: {}, runAt: new Date(occurrence.getTime() + 3_600_000) });
    });

    it.each([
      ['hands back', true],
      ['can not save its failure', false],
    ])(
      'does not skip an occurrence that comes due during a first run that %s',
      async (_, isServiceDown) => {
        jest.spyOn(Date, 'now').mockReturnValue(occurrence.getTime() + 59 * 60_000);
        runTask = jest.fn().mockImplementation(async () => {
          jest.spyOn(Date, 'now').mockReturnValue(occurrence.getTime() + 61 * 60_000);
          throw isServiceDown ? new RenderServiceUnavailableError('down') : new Error('failure');
        });
        await registerExportType();
        store.setReportFailed = jest.fn().mockRejectedValue(new Error('not saved'));

        const result = await (await createRunner({ state: {} })).run();

        expect(store.addReport).toHaveBeenCalledTimes(1);
        expect(result).toEqual(
          expect.objectContaining({
            state: expect.objectContaining({ nextRunAt: occurrence.getTime() + 3_600_000 }),
          })
        );
      }
    );

    it('returns the next occurrence of the schedule when a rescheduled run finishes', async () => {
      runTask = jest.fn().mockResolvedValue({ content_type: 'application/pdf', metrics: {} });
      await registerExportType();

      const result = await (
        await createRunner({
          runAt: new Date(occurrence.getTime() + 15_000),
          state: pendingState({ resumeAt: occurrence.getTime() + 15_000 }),
        })
      ).run();

      expect(result).toEqual({ state: {}, runAt: new Date(occurrence.getTime() + 3_600_000) });
    });

    describe('when the hand-back state of an earlier run was not saved', () => {
      beforeEach(async () => {
        runTask = jest.fn().mockResolvedValue({ content_type: 'application/pdf', metrics: {} });
        await registerExportType();
        soClient.get = jest.fn().mockResolvedValue({
          ...scheduledReport,
          attributes: { ...scheduledReport.attributes, jobType: 'PNGV2' },
        });
        const startDeps = await mockReporting.getPluginStartDeps();
        jest
          .spyOn(mockReporting, 'getPluginStartDeps')
          .mockResolvedValue({ ...startDeps, pageRenderScreenshotting: {} } as never);
      });

      it('resumes the report it left processing instead of creating a second one', async () => {
        store.findInterruptedScheduledReport = jest.fn().mockResolvedValue(thisSavedReport);

        await (await createRunner({ state: {} })).run();

        expect(store.findInterruptedScheduledReport).toHaveBeenCalledWith({
          scheduledReportId: 'report-so-id',
          runAt: occurrence,
        });
        expect(store.addReport).not.toHaveBeenCalled();
        expect(store.findReportFromTask).toHaveBeenCalledWith({
          id: thisSavedReport._id,
          index: thisSavedReport._index,
        });
      });

      it('still resumes it when Task Manager reclaims the task after the task timeout', async () => {
        store.findInterruptedScheduledReport = jest.fn().mockResolvedValue(thisSavedReport);
        jest.spyOn(Date, 'now').mockReturnValue(occurrence.getTime() + 6 * 60_000);

        await (await createRunner({ state: {} })).run();

        expect(store.addReport).not.toHaveBeenCalled();
        expect(store.setReportFailed).not.toHaveBeenCalled();
        expect(store.findReportFromTask).toHaveBeenCalledWith({
          id: thisSavedReport._id,
          index: thisSavedReport._index,
        });
      });

      it('times the wait of the resumed report from the run that was cut short', async () => {
        const startedAt = new Date(occurrence.getTime() + 2_000);
        store.findInterruptedScheduledReport = jest
          .fn()
          .mockResolvedValue(
            new SavedReport({ ...thisSavedReport, started_at: startedAt.toISOString() })
          );

        await (await createRunner({ state: {} })).run();

        expect(runTask.mock.calls[0][0].taskInstanceFields.report.firstRunAt).toEqual(startedAt);
      });

      it('fails it when the occurrence is 55 minutes old', async () => {
        store.findInterruptedScheduledReport = jest.fn().mockResolvedValue(thisSavedReport);
        jest.spyOn(Date, 'now').mockReturnValue(occurrence.getTime() + 55 * 60_000);

        await (await createRunner({ state: {} })).run();

        expect(store.setReportFailed).toHaveBeenCalledTimes(1);
        expect(store.addReport).not.toHaveBeenCalled();
      });

      it.each([
        ['Elasticsearch is unavailable', new EsErrors.ConnectionError('es')],
        ['the search was incomplete', new IncompleteSearchError('shards')],
      ])('looks again before creating a report when %s', async (_, error) => {
        store.findInterruptedScheduledReport = jest
          .fn()
          .mockRejectedValueOnce(error)
          .mockResolvedValue(thisSavedReport);

        const result = (await (await createRunner({ state: {} })).run()) as {
          runAt: Date;
          state: Record<string, unknown>;
        };

        const retryAt = occurrence.getTime() + 40_000;
        expect(result).toEqual({
          runAt: new Date(retryAt),
          state: {
            occurrenceRunAt: occurrence.getTime(),
            resumeAt: retryAt,
            searchUntil: occurrence.getTime() + 55 * 60_000,
            nextRunAt: occurrence.getTime() + 3_600_000,
          },
          taskRunError: expect.any(Error),
        });
        expect(() =>
          scheduledTaskStateSchemaByVersion[1].schema.validate(result.state)
        ).not.toThrow();

        const next = await (await createRunner({ runAt: result.runAt, state: result.state })).run();

        expect(store.findInterruptedScheduledReport).toHaveBeenLastCalledWith({
          scheduledReportId: 'report-so-id',
          runAt: occurrence,
        });
        expect(store.addReport).not.toHaveBeenCalled();
        expect(runTask).toHaveBeenCalledTimes(1);
        expect(next).toEqual({ state: {}, runAt: new Date(occurrence.getTime() + 3_600_000) });
      });

      describe('when the search still fails 55 minutes into the occurrence', () => {
        const minutes = (count: number) => occurrence.getTime() + count * 60_000;
        const nextOccurrence = new Date(minutes(60));

        beforeEach(() => {
          store.findInterruptedScheduledReport = jest
            .fn()
            .mockRejectedValue(new EsErrors.ConnectionError('es'));
        });

        it('waits for the next occurrence without creating a report', async () => {
          jest.spyOn(Date, 'now').mockReturnValue(minutes(55));

          const result = await (
            await createRunner({
              state: {
                occurrenceRunAt: minutes(0),
                resumeAt: minutes(0),
                searchUntil: minutes(55),
                nextRunAt: minutes(60),
              },
            })
          ).run();

          expect(store.addReport).not.toHaveBeenCalled();
          expect(result).toEqual({
            state: {},
            runAt: nextOccurrence,
            taskRunError: expect.any(Error),
          });
        });

        it('searches for 5 minutes when the task starts that late, and does not skip the next occurrence', async () => {
          jest.spyOn(Date, 'now').mockReturnValue(minutes(58));
          const first = (await (await createRunner({ state: {} })).run()) as {
            runAt: Date;
            state: Record<string, unknown>;
          };
          expect(first).toMatchObject({
            runAt: new Date(minutes(58) + 10_000),
            state: { occurrenceRunAt: minutes(0), searchUntil: minutes(63) },
          });

          // The schedule being unreadable does not end the search early.
          const getSchedule = soClient.get;
          soClient.get = jest.fn().mockRejectedValue(new EsErrors.ConnectionError('es'));
          jest.spyOn(Date, 'now').mockReturnValue(minutes(59));
          const second = (await (await createRunner({ ...first })).run()) as typeof first;
          expect(second.state).toMatchObject({ searchUntil: minutes(63) });
          soClient.get = getSchedule;

          jest.spyOn(Date, 'now').mockReturnValue(minutes(63));
          const last = await (await createRunner({ ...second })).run();

          expect(store.addReport).not.toHaveBeenCalled();
          expect(last).toMatchObject({ state: {}, runAt: nextOccurrence });
        });

        it('fails a report it finds late, and does not skip the next occurrence', async () => {
          store.findInterruptedScheduledReport = jest.fn().mockResolvedValue(thisSavedReport);
          jest.spyOn(Date, 'now').mockReturnValue(minutes(61));

          const result = await (
            await createRunner({
              state: {
                occurrenceRunAt: minutes(0),
                resumeAt: minutes(0),
                searchUntil: minutes(63),
                nextRunAt: minutes(60),
              },
            })
          ).run();

          expect(store.setReportFailed).toHaveBeenCalledTimes(1);
          expect(store.addReport).not.toHaveBeenCalled();
          expect(result).toMatchObject({ state: {}, runAt: nextOccurrence });
        });
      });

      it('tries again when a report found on the second look can not be claimed', async () => {
        store.findInterruptedScheduledReport = jest.fn().mockResolvedValue(thisSavedReport);
        store.findReportFromTask = jest.fn().mockRejectedValue(new EsErrors.ConnectionError('es'));
        const runAt = new Date(occurrence.getTime() + 20_000);

        const result = await (
          await createRunner({
            runAt,
            state: { occurrenceRunAt: occurrence.getTime(), resumeAt: runAt.getTime() },
          })
        ).run();

        expect(result).toMatchObject({
          runAt: new Date(occurrence.getTime() + 40_000),
          state: { reportId: thisSavedReport._id, occurrenceRunAt: occurrence.getTime() },
        });
      });

      it('creates the report of the occurrence when the second look finds none', async () => {
        store.findInterruptedScheduledReport = jest.fn().mockResolvedValue(undefined);
        const runAt = new Date(occurrence.getTime() + 40_000);

        await (
          await createRunner({
            runAt,
            state: { occurrenceRunAt: occurrence.getTime(), resumeAt: runAt.getTime() },
          })
        ).run();

        expect((store.addReport as jest.Mock).mock.calls[0][0].created_at).toBe(
          occurrence.toISOString()
        );
      });

      it('creates the report when looking for one fails for good', async () => {
        store.findInterruptedScheduledReport = jest.fn().mockRejectedValue(new Error('mapping'));

        await (await createRunner({ state: {} })).run();

        expect(store.addReport).toHaveBeenCalledTimes(1);
      });

      it('creates the report when none was left processing', async () => {
        store.findInterruptedScheduledReport = jest.fn().mockResolvedValue(undefined);

        await (await createRunner({ state: {} })).run();

        expect(store.addReport).toHaveBeenCalledTimes(1);
      });
    });
  });

  it('fails without running the export type when a serverless feature flag has disabled it', async () => {
    configType = createMockConfigSchema({ capture: { maxAttempts: 3 } });
    mockReporting = await createMockReportingCore(configType);
    const isExportTypeEnabled = jest
      .spyOn(mockReporting, 'isExportTypeEnabled')
      .mockResolvedValue(false);
    const runThisTaskFn = jest.fn();
    mockReporting.getExportTypesRegistry().register({
      id: 'test2',
      name: 'Test2',
      setup: jest.fn(),
      start: jest.fn(),
      createJob: () => new Promise(() => {}),
      runTask: runThisTaskFn,
      shouldNotifyUsage: () => true,
      getFeatureUsageName: () => 'Reporting: test2 scheduled export',
      notifyUsage: jest.fn(),
      jobContentEncoding: 'base64',
      jobType: 'test2',
      validLicenses: [],
    } as unknown as ExportType);
    const store = await mockReporting.getStore();
    const thisSavedReport = new SavedReport({ ...savedReportData, jobtype: 'test2' });
    store.addReport = jest.fn().mockImplementation(async () => thisSavedReport);
    store.setReportFailed = jest.fn();

    const task = new RunScheduledReportTask({
      reporting: mockReporting,
      config: configType,
      logger,
    });
    await task.init(taskManagerMock.createStart(), emailNotificationService);
    const taskRunner = task.getTaskDefinition().createTaskRunner({
      taskInstance: {
        id: 'report-so-id',
        runAt: new Date('2023-10-01T00:00:00Z'),
        params: {
          id: 'report-so-id',
          jobtype: 'test2',
          schedule: {
            rrule: { freq: Frequency.DAILY, interval: 2, tzid: 'UTC' },
          },
        },
      },
      fakeRequest: fakeRawRequest,
    } as unknown as RunContext);

    const error = await taskRunner.run().catch((err: Error) => err);

    expect(error).toBeInstanceOf(ExportTypeUnavailableError);
    expect((error as Error).message).toContain('Export type test2 is disabled');
    // Unrecoverable would delete the recurring task and end the schedule.
    expect(isUnrecoverableError(error as Error)).toBe(false);
    expect(getErrorSource(error as Error)).toBe(TaskErrorSource.USER);
    expect(isExportTypeEnabled).toHaveBeenCalledTimes(1);
    expect(isExportTypeEnabled).toHaveBeenCalledWith('test2', ScheduleType.SCHEDULED);
    expect(runThisTaskFn).not.toHaveBeenCalled();
    expect(store.setReportFailed).toHaveBeenCalled();
  });

  it('fails without retrying when no export type is registered for the job type', async () => {
    configType = createMockConfigSchema({ capture: { maxAttempts: 3 } });
    mockReporting = await createMockReportingCore(configType);
    const store = await mockReporting.getStore();
    const thisSavedReport = new SavedReport({ ...savedReportData, jobtype: 'unregistered' });
    store.addReport = jest.fn().mockImplementation(async () => thisSavedReport);
    store.setReportFailed = jest.fn();

    const task = new RunScheduledReportTask({
      reporting: mockReporting,
      config: configType,
      logger,
    });
    await task.init(taskManagerMock.createStart(), emailNotificationService);
    const taskRunner = task.getTaskDefinition().createTaskRunner({
      taskInstance: {
        id: 'report-so-id',
        runAt: new Date('2023-10-01T00:00:00Z'),
        params: {
          id: 'report-so-id',
          jobtype: 'unregistered',
          schedule: {
            rrule: { freq: Frequency.DAILY, interval: 2, tzid: 'UTC' },
          },
        },
      },
      fakeRequest: fakeRawRequest,
    } as unknown as RunContext);

    const error = await taskRunner.run().catch((err: Error) => err);

    expect(error).toBeInstanceOf(ExportTypeUnavailableError);
    expect((error as Error).message).toContain('No export type from unregistered found');
    expect(isUnrecoverableError(error as Error)).toBe(false);
    expect(getErrorSource(error as Error)).toBe(TaskErrorSource.USER);
    expect(mockGetContentStream).not.toHaveBeenCalled();
    expect(store.setReportFailed).toHaveBeenCalled();
  });

  it('should retry up to maxRetries', async () => {
    jest.useFakeTimers();
    const runAt = new Date('2023-10-01T00:00:00Z');
    configType = createMockConfigSchema({ capture: { maxAttempts: 2 } });
    mockReporting = await createMockReportingCore(configType);
    const runThisTaskFn = jest.fn().mockImplementation(() => {
      throw new Error('failure generating report');
    });
    mockReporting.getExportTypesRegistry().register({
      id: 'test2',
      name: 'Test2',
      setup: jest.fn(),
      start: jest.fn(),
      createJob: () => new Promise(() => {}),
      runTask: runThisTaskFn,
      shouldNotifyUsage: () => true,
      getFeatureUsageName: () => 'Reporting: test2 scheduled export',
      notifyUsage: jest.fn(),
      jobContentEncoding: 'base64',
      jobType: 'test2',
      validLicenses: [],
    } as unknown as ExportType);
    const store = await mockReporting.getStore();
    const thisSavedReport = new SavedReport({ ...savedReportData, jobtype: 'test2' });
    store.addReport = jest.fn().mockImplementation(async () => thisSavedReport);
    store.setReportFailed = jest.fn(() =>
      Promise.resolve({
        _id: 'test',
        jobtype: 'test1',
        status: 'processing',
      } as unknown as estypes.UpdateUpdateWriteResponseBase<ReportDocument>)
    );
    const task = new RunScheduledReportTask({
      reporting: mockReporting,
      config: configType,
      logger,
    });

    const mockTaskManager = taskManagerMock.createStart();
    await task.init(mockTaskManager, emailNotificationService);

    const taskDef = task.getTaskDefinition();
    const taskRunner = taskDef.createTaskRunner({
      taskInstance: {
        id: 'report-so-id',
        runAt,
        params: {
          id: 'report-so-id',
          jobtype: 'test2',
          schedule: {
            rrule: { freq: Frequency.DAILY, interval: 2, tzid: 'UTC' },
          },
        },
      },
      fakeRequest: fakeRawRequest,
    } as unknown as RunContext);

    const runPromise = taskRunner.run();
    const expectPromise = expect(runPromise).rejects.toThrow('failure generating report');
    // Advance past all retry delays
    for (let i = 0; i < 10; i++) {
      await jest.advanceTimersByTimeAsync(MAX_DELAY_SECONDS * 2 * 1000);
    }
    await expectPromise;

    expect(runThisTaskFn).toHaveBeenCalledTimes(2); // should retry 2 times
    expect(logger.error).toHaveBeenCalledWith(
      new Error(
        `Saving execution error for test2 job 290357209345723095: Error: failure generating report`
      ),
      { tags: [thisSavedReport._id] }
    );
    expect(store.setReportFailed).toHaveBeenCalledWith(thisSavedReport, {
      output: {
        content: `ReportingError(code: unknown_error) \"failure generating report\"`,
        content_type: null,
        error_code: 'unknown_error',
        size: 63,
        warnings: [`ReportingError(code: unknown_error) \"failure generating report\"`],
      },
      completed_at: expect.any(String),
      error: expect.objectContaining({ name: 'Error', message: 'failure generating report' }),
    });
    jest.useRealTimers();
  });

  it('does not retry when the browser closed unexpectedly, and keeps the schedule', async () => {
    configType = createMockConfigSchema({ capture: { maxAttempts: 3 } });
    mockReporting = await createMockReportingCore(configType);
    const runThisTaskFn = jest
      .fn()
      .mockRejectedValue(new errors.BrowserClosedUnexpectedly('Browser was closed unexpectedly!'));
    mockReporting.getExportTypesRegistry().register({
      id: 'test2',
      name: 'Test2',
      setup: jest.fn(),
      start: jest.fn(),
      createJob: () => new Promise(() => {}),
      runTask: runThisTaskFn,
      shouldNotifyUsage: () => true,
      getFeatureUsageName: () => 'Reporting: test2 scheduled export',
      notifyUsage: jest.fn(),
      jobContentEncoding: 'base64',
      jobType: 'test2',
      validLicenses: [],
    } as unknown as ExportType);
    const store = await mockReporting.getStore();
    const thisSavedReport = new SavedReport({ ...savedReportData, jobtype: 'test2' });
    store.addReport = jest.fn().mockImplementation(async () => thisSavedReport);
    store.setReportFailed = jest.fn().mockResolvedValue({ _id: 'test', jobtype: 'test2' });
    store.setReportError = jest.fn();
    const task = new RunScheduledReportTask({
      reporting: mockReporting,
      config: configType,
      logger,
    });
    await task.init(taskManagerMock.createStart(), emailNotificationService);

    const schedule = { rrule: { freq: Frequency.DAILY, interval: 2, tzid: 'UTC' } };
    const taskRunner = task.getTaskDefinition().createTaskRunner({
      taskInstance: {
        id: 'report-so-id',
        runAt: new Date('2023-10-01T00:00:00Z'),
        schedule,
        params: { id: 'report-so-id', jobtype: 'test2', schedule },
      },
      fakeRequest: fakeRawRequest,
    } as unknown as RunContext);

    const error: Error = await taskRunner.run().then(
      () => {
        throw new Error('Expected the task run to fail');
      },
      (runError: Error) => runError
    );

    expect(runThisTaskFn).toHaveBeenCalledTimes(1); // two retries were left
    expect(store.setReportError).not.toHaveBeenCalled();
    expect(store.setReportFailed).toHaveBeenCalledWith(
      thisSavedReport,
      expect.objectContaining({
        completed_at: expect.any(String),
        output: expect.objectContaining({
          error_code: 'browser_unexpectedly_closed_error',
          content: expect.stringContaining('the browser closed unexpectedly'),
        }),
      })
    );
    // an unrecoverable error would delete the recurring task, and with it the schedule
    expect(error).toBeInstanceOf(errors.BrowserClosedUnexpectedly);
    expect(isUnrecoverableError(error)).toBe(false);
  });

  describe('when an earlier run of the same occurrence did not record an outcome', () => {
    const RUN_AT = new Date('2023-10-01T00:00:00Z');
    const interruptedReport = new SavedReport({
      ...savedReportData,
      _id: 'interrupted-report-id',
      jobtype: 'PNGV2',
      created_at: RUN_AT.toISOString(),
    });

    const setupRerunTask = async (jobType: string = 'PNGV2') => {
      soClient.get = jest.fn().mockResolvedValue({
        ...scheduledReport,
        attributes: { ...scheduledReport.attributes, jobType },
      });
      // stands in for the real export type of the job type
      jest.spyOn(mockReporting.getExportTypesRegistry(), 'getByJobType').mockReturnValue({
        id: 'test1',
        notifyUsage,
        runTask: runTaskFn,
        jobContentEncoding: 'base64',
        jobContentExtension: 'png',
        jobType,
      } as unknown as ExportType);
      const newReport = new SavedReport({ ...savedReportData, jobtype: jobType });
      reportStore.addReport = jest.fn().mockResolvedValue(newReport);
      reportStore.findInterruptedScheduledReport = jest.fn().mockResolvedValue(interruptedReport);
      reportStore.setReportFailed = jest.fn().mockResolvedValue({});
      reportStore.setReportCompleted = jest
        .fn()
        .mockResolvedValue({ _seq_no: 24, _primary_term: 1 });
      const { asInternalUser: esClient } = await mockReporting.getEsClient();
      (esClient.get as unknown as jest.Mock).mockResolvedValue({ _seq_no: 23, _primary_term: 1 });

      const task = new RunScheduledReportTask({
        reporting: mockReporting,
        config: configType,
        logger,
      });
      await task.init(taskManagerMock.createStart(), emailNotificationService);

      const schedule = { rrule: { freq: Frequency.DAILY, interval: 2, tzid: 'UTC' } };
      const taskRunner = task.getTaskDefinition().createTaskRunner({
        taskInstance: {
          id: 'report-so-id',
          runAt: RUN_AT,
          schedule,
          params: { id: 'report-so-id', jobtype: jobType, schedule },
        },
        fakeRequest: fakeRawRequest,
      } as unknown as RunContext);

      const run = (): Promise<Error | undefined> =>
        taskRunner.run().then(
          () => undefined,
          (runError: Error) => runError
        );

      return { run, esClient };
    };

    it('fails the report that run left processing, and waits for the next scheduled run', async () => {
      const { run } = await setupRerunTask();

      const error = await run();

      expect(reportStore.findInterruptedScheduledReport).toHaveBeenCalledWith({
        scheduledReportId: 'report-so-id',
        runAt: RUN_AT,
      });
      expect(reportStore.addReport).not.toHaveBeenCalled();
      expect(runTaskFn).not.toHaveBeenCalled();
      expect(reportStore.setReportFailed).toHaveBeenCalledWith(
        interruptedReport,
        expect.objectContaining({
          completed_at: expect.any(String),
          output: expect.objectContaining({
            error_code: 'kibana_stopped_unexpectedly_error',
            content: expect.stringContaining('Kibana stopped unexpectedly'),
          }),
        })
      );
      // an unrecoverable error would delete the recurring task, and with it the schedule
      expect(isUnrecoverableError(error!)).toBe(false);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('most likely because Kibana stopped unexpectedly'),
        { tags: ['interrupted-report-id'] }
      );
    });

    it('does not overwrite an outcome that the earlier run saved in the meantime', async () => {
      const { run, esClient } = await setupRerunTask();
      const seqNoAsRead = interruptedReport._seq_no;
      // the earlier run was still going, and has completed the report since it was read
      (esClient.get as unknown as jest.Mock).mockResolvedValue({
        _seq_no: seqNoAsRead + 1,
        _primary_term: interruptedReport._primary_term,
      });

      await run();

      // saved against the report as it was read, so that Elasticsearch rejects the write
      expect(esClient.get).not.toHaveBeenCalled();
      expect(reportStore.setReportFailed).toHaveBeenCalledWith(
        interruptedReport,
        expect.anything()
      );
      expect(interruptedReport._seq_no).toBe(seqNoAsRead);
    });

    it('generates the report when no earlier run left one processing', async () => {
      const { run } = await setupRerunTask();
      reportStore.findInterruptedScheduledReport = jest.fn().mockResolvedValue(undefined);

      expect(await run()).toBeUndefined();

      expect(reportStore.addReport).toHaveBeenCalledTimes(1);
      expect(runTaskFn).toHaveBeenCalledTimes(1);
      expect(reportStore.setReportFailed).not.toHaveBeenCalled();
    });

    it('generates a report of another type again, without looking for an earlier run', async () => {
      const { run } = await setupRerunTask('csv_searchsource');

      expect(await run()).toBeUndefined();

      expect(reportStore.findInterruptedScheduledReport).not.toHaveBeenCalled();
      expect(reportStore.addReport).toHaveBeenCalledTimes(1);
      expect(runTaskFn).toHaveBeenCalledTimes(1);
    });

    it('generates the report when looking for an earlier run fails', async () => {
      const { run } = await setupRerunTask();
      reportStore.findInterruptedScheduledReport = jest
        .fn()
        .mockRejectedValue(new Error('search failed'));

      expect(await run()).toBeUndefined();

      expect(reportStore.addReport).toHaveBeenCalledTimes(1);
      expect(runTaskFn).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledWith(
        new Error(
          'Error in finding an interrupted run of scheduled report report-so-id: Error: search failed'
        ),
        expect.anything()
      );
    });
  });

  describe('timeout classification', () => {
    // Runs a scheduled report whose runTask resolves (with the given result) only once the
    // internal queue timeout cancels it - mirroring how the CSV searchsource path returns
    // partial data on timeout - and exhausts every retry attempt. Returns the rejected error
    // and the runTask mock so callers can assert the retry count.
    const runTimedOutScheduledTask = async (
      result: Partial<TaskRunResult>,
      { maxAttempts }: { maxAttempts: number }
    ): Promise<{ error: Error | undefined; runTaskMock: jest.Mock }> => {
      jest.useFakeTimers();
      // A 1ms queue timeout ensures the internal timer cancels each attempt promptly.
      configType = createMockConfigSchema({ capture: { maxAttempts }, queue: { timeout: 1 } });
      mockReporting = await createMockReportingCore(configType);
      mockStream = createStreamMock();

      const timedOutRunTaskFn = jest.fn().mockImplementation(
        ({ cancellationToken }: { cancellationToken: CancellationToken }) =>
          new Promise<TaskRunResult>((resolve) => {
            cancellationToken.on(() => resolve(result as TaskRunResult));
          })
      );
      mockReporting.getExportTypesRegistry().register({
        id: 'test2',
        name: 'Test2',
        setup: jest.fn(),
        start: jest.fn(),
        createJob: () => new Promise(() => {}),
        runTask: timedOutRunTaskFn,
        shouldNotifyUsage: () => true,
        getFeatureUsageName: () => 'Reporting: test2 scheduled export',
        notifyUsage: jest.fn(),
        jobContentEncoding: 'base64',
        jobType: 'test2',
        validLicenses: [],
      } as unknown as ExportType);

      const store = await mockReporting.getStore();
      const thisSavedReport = new SavedReport({ ...savedReportData, jobtype: 'test2' });
      store.addReport = jest.fn().mockImplementation(async () => thisSavedReport);
      store.setReportFailed = jest.fn(() =>
        Promise.resolve({
          _id: 'test',
          jobtype: 'test1',
          status: 'processing',
        } as unknown as estypes.UpdateUpdateWriteResponseBase<ReportDocument>)
      );
      store.setReportError = jest.fn();

      const task = new RunScheduledReportTask({
        reporting: mockReporting,
        config: configType,
        logger,
      });
      const mockTaskManager = taskManagerMock.createStart();
      await task.init(mockTaskManager, emailNotificationService);

      const taskDef = task.getTaskDefinition();
      const taskRunner = taskDef.createTaskRunner({
        taskInstance: {
          id: 'report-so-id',
          runAt: new Date('2023-10-01T00:00:00Z'),
          params: {
            id: 'report-so-id',
            jobtype: 'test2',
            schedule: {
              rrule: { freq: Frequency.DAILY, interval: 2, tzid: 'UTC' },
            },
          },
        },
        fakeRequest: fakeRawRequest,
      } as unknown as RunContext);

      let error: Error | undefined;
      const runPromise = taskRunner.run().catch((err) => {
        error = err;
      });
      // Advance past the internal queue timeout(s) and all retry delays.
      for (let i = 0; i < 10; i++) {
        await jest.advanceTimersByTimeAsync(MAX_DELAY_SECONDS * 2 * 1000);
      }
      await runPromise;
      jest.useRealTimers();

      return { error, runTaskMock: timedOutRunTaskFn };
    };

    it('classifies a timed-out run as a user error after exhausting retries', async () => {
      const { error, runTaskMock } = await runTimedOutScheduledTask(
        { content_type: 'text/csv', warnings: ['row count mismatch'], user_error: true },
        { maxAttempts: 2 }
      );

      expect(runTaskMock).toHaveBeenCalledTimes(2); // times out on every retry
      expect(error).toBeInstanceOf(QueueTimeoutError);
      expect(getErrorSource(error!)).toEqual(TaskErrorSource.USER);
    });

    it('does not classify a timed-out run as a user error when user_error is falsy', async () => {
      const { error, runTaskMock } = await runTimedOutScheduledTask(
        { content_type: 'text/csv', warnings: [] },
        { maxAttempts: 2 }
      );

      expect(runTaskMock).toHaveBeenCalledTimes(2);
      expect(error).toBeInstanceOf(QueueTimeoutError);
      expect(getErrorSource(error!)).not.toEqual(TaskErrorSource.USER);
    });

    it('force-fails a run whose runTask never honors the cancellation token', async () => {
      jest.useFakeTimers();
      configType = createMockConfigSchema({ capture: { maxAttempts: 1 }, queue: { timeout: 1 } });
      mockReporting = await createMockReportingCore(configType);
      mockStream = createStreamMock();

      // Never resolves, and ignores the cancellation token entirely.
      const hangingRunTaskFn = jest
        .fn()
        .mockImplementation(() => new Promise<TaskRunResult>(() => {}));
      mockReporting.getExportTypesRegistry().register({
        id: 'test3',
        name: 'Test3',
        setup: jest.fn(),
        start: jest.fn(),
        createJob: () => new Promise(() => {}),
        runTask: hangingRunTaskFn,
        shouldNotifyUsage: () => true,
        getFeatureUsageName: () => 'Reporting: test3 scheduled export',
        notifyUsage: jest.fn(),
        jobContentEncoding: 'base64',
        jobType: 'test3',
        validLicenses: [],
      } as unknown as ExportType);

      const store = await mockReporting.getStore();
      const thisSavedReport = new SavedReport({ ...savedReportData, jobtype: 'test3' });
      store.addReport = jest.fn().mockImplementation(async () => thisSavedReport);
      store.setReportFailed = jest.fn(() =>
        Promise.resolve({
          _id: 'test',
          jobtype: 'test3',
          status: 'processing',
        } as unknown as estypes.UpdateUpdateWriteResponseBase<ReportDocument>)
      );
      store.setReportError = jest.fn();

      const task = new RunScheduledReportTask({
        reporting: mockReporting,
        config: configType,
        logger,
      });
      const mockTaskManager = taskManagerMock.createStart();
      await task.init(mockTaskManager, emailNotificationService);

      const taskDef = task.getTaskDefinition();
      const taskRunner = taskDef.createTaskRunner({
        taskInstance: {
          id: 'report-so-id',
          runAt: new Date('2023-10-01T00:00:00Z'),
          params: {
            id: 'report-so-id',
            jobtype: 'test3',
            schedule: { rrule: { freq: Frequency.DAILY, interval: 2, tzid: 'UTC' } },
          },
        },
        fakeRequest: fakeRawRequest,
      } as unknown as RunContext);

      let error: Error | undefined;
      const runPromise = taskRunner.run().catch((err) => {
        error = err;
      });
      // Advance past the internal queue timeout, the hard-timeout grace period, and all retry delays.
      for (let i = 0; i < 10; i++) {
        await jest.advanceTimersByTimeAsync(MAX_DELAY_SECONDS * 2 * 1000);
      }
      await runPromise;
      jest.useRealTimers();

      expect(hangingRunTaskFn).toHaveBeenCalled();
      expect(error).toBeInstanceOf(QueueTimeoutError);
    });
  });
  // Regression test for https://github.com/elastic/kibana/issues/255230: after an attempt advances
  // the doc's seq_no, the retry must refresh the OCC values instead of reusing the stale ones.
  it('retries with fresh seq_no/primary_term and tears down the failed stream', async () => {
    jest.useFakeTimers();
    configType = createMockConfigSchema({ capture: { maxAttempts: 2 } });
    mockReporting = await createMockReportingCore(configType);

    // the doc's actual seq_no/primary_term after attempt 1's writeHead advanced it
    const freshSeqNo = 42;
    const freshPrimaryTerm = 354001;

    // attempt 1 fails, attempt 2 succeeds
    const runThisTaskFn = jest
      .fn()
      .mockImplementationOnce(() => {
        throw new Error('failure generating report');
      })
      .mockResolvedValueOnce({ content_type: 'text/csv' });
    mockReporting.getExportTypesRegistry().register({
      id: 'test2',
      name: 'Test2',
      setup: jest.fn(),
      start: jest.fn(),
      createJob: () => new Promise(() => {}),
      runTask: runThisTaskFn,
      shouldNotifyUsage: () => true,
      getFeatureUsageName: () => 'Reporting: test2 scheduled export',
      notifyUsage: jest.fn(),
      jobContentEncoding: 'base64',
      jobContentExtension: 'csv',
      jobType: 'test2',
      validLicenses: [],
    } as unknown as ExportType);

    const streamAttempt1 = createStreamMock({ seqNo: freshSeqNo, primaryTerm: freshPrimaryTerm });
    const streamAttempt2 = createStreamMock({ seqNo: 43, primaryTerm: freshPrimaryTerm });
    mockGetContentStream
      .mockImplementationOnce(() => streamAttempt1)
      .mockImplementationOnce(() => streamAttempt2);

    // refreshReportSeqNo re-fetches the doc; return the advanced values
    const { asInternalUser: esClient } = await mockReporting.getEsClient();
    (esClient.get as unknown as jest.Mock).mockResolvedValue({
      _id: savedReportData._id,
      _index: savedReportData._index,
      _seq_no: freshSeqNo,
      _primary_term: freshPrimaryTerm,
      found: true,
      _source: { ...savedReportData, jobtype: 'test2' },
    });

    const store = await mockReporting.getStore();
    const thisSavedReport = new SavedReport({ ...savedReportData, jobtype: 'test2' });
    store.addReport = jest.fn().mockImplementation(async () => thisSavedReport);
    store.setReportError = jest.fn(() =>
      Promise.resolve({
        _id: savedReportData._id,
        jobtype: 'test2',
        status: 'processing',
      } as unknown as estypes.UpdateUpdateWriteResponseBase<ReportDocument>)
    );
    mockReporting.getEventTracker = jest.fn().mockReturnValue(mockEventTracker);

    const task = new RunScheduledReportTask({
      reporting: mockReporting,
      config: configType,
      logger,
    });
    jest
      // @ts-expect-error TS compilation fails: this overrides a private method of the RunScheduledReportTask instance
      .spyOn(task, 'completeJob')
      .mockResolvedValue({
        _id: savedReportData._id,
        jobtype: 'test2',
        status: 'completed',
      } as never);

    const mockTaskManager = taskManagerMock.createStart();
    await task.init(mockTaskManager, emailNotificationService);

    const taskDef = task.getTaskDefinition();
    const taskRunner = taskDef.createTaskRunner({
      taskInstance: {
        id: 'report-so-id',
        runAt: new Date('2023-10-01T00:00:00Z'),
        params: {
          id: 'report-so-id',
          jobtype: 'test2',
          schedule: {
            rrule: { freq: Frequency.DAILY, interval: 2, tzid: 'UTC' },
          },
        },
      },
      fakeRequest: fakeRawRequest,
    } as unknown as RunContext);

    const runPromise = taskRunner.run();
    // Advance past all retry delays
    for (let i = 0; i < 10; i++) {
      await jest.advanceTimersByTimeAsync(MAX_DELAY_SECONDS * 2 * 1000);
    }
    await runPromise;

    expect(runThisTaskFn).toHaveBeenCalledTimes(2);
    expect(mockGetContentStream).toHaveBeenCalledTimes(2);

    // attempt 1 uses the OCC values from claim time
    expect(mockGetContentStream.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        if_seq_no: savedReportData._seq_no,
        if_primary_term: savedReportData._primary_term,
      })
    );

    // the retry must use the doc's current (refreshed) values, not the stale ones
    expect(mockGetContentStream.mock.calls[1][1]).toEqual(
      expect.objectContaining({
        if_seq_no: freshSeqNo,
        if_primary_term: freshPrimaryTerm,
      })
    );

    // the failed attempt's stream must be torn down so it can't keep writing
    expect(streamAttempt1.destroy).toHaveBeenCalled();

    jest.useRealTimers();
  });

  describe('notify', () => {
    it('sends an email notification', async () => {
      mockReporting.getEventTracker = jest.fn().mockReturnValue(mockEventTracker);
      const task = new RunScheduledReportTask({
        reporting: mockReporting,
        config: configType,
        logger,
      });
      const mockTaskManager = taskManagerMock.createStart();
      await task.init(mockTaskManager, emailNotificationService);
      const taskInstance = {
        id: 'task-id',
        runAt: new Date('2025-06-04T00:00:00Z'),
        params: { id: 'report-so-id', jobtype: 'test1' },
      };
      const byteSize = 2097152; // 2MB
      const output = { content_type: 'application/pdf' };

      // @ts-expect-error
      await task.notify(savedReport, taskInstance, output, byteSize, scheduledReport, 'default');
      expect(soClient.get).not.toHaveBeenCalled();
      expect(emailNotificationService.notify).toHaveBeenCalledWith({
        contentType: 'application/pdf',
        emailParams: {
          bcc: ['test2@test.com'],
          cc: undefined,
          message: 'Your scheduled report is attached for you to download or share.',
          spaceId: 'default',
          subject: 'Test Report-2025-06-04T00:00:00.000Z scheduled report',
          to: ['test1@test.com'],
        },
        filename: 'Test Report-2025-06-04T00:00:00.000Z.pdf',
        id: '290357209345723095',
        index: '.reporting-fantastic',
        relatedObject: {
          id: 'report-so-id',
          namespace: 'default',
          type: 'scheduled-report',
        },
        reporting: mockReporting,
      });
      expect(mockReporting.getEventTracker).toHaveBeenCalledWith(
        '290357209345723095',
        'test1',
        'test'
      );
      expect(mockEventTracker.completeNotification).toHaveBeenCalledWith({
        byteSize: 2097152,
        scheduleType: 'scheduled',
        scheduledTaskId: 'report-so-id',
      });
    });

    it('handles invalid email template errors, reporting them in the notification text', async () => {
      mockReporting.getEventTracker = jest.fn().mockReturnValue(mockEventTracker);
      const task = new RunScheduledReportTask({
        reporting: mockReporting,
        config: configType,
        logger,
      });
      const mockTaskManager = taskManagerMock.createStart();
      await task.init(mockTaskManager, emailNotificationService);
      const taskInstance = {
        id: 'task-id',
        runAt: new Date('2025-06-04T00:00:00Z'),
        params: { id: 'report-so-id', jobtype: 'test1' },
      };
      const byteSize = 2097152; // 2MB
      const output = {
        content_type: 'application/pdf',
        csv_contains_formulas: false,
        max_size_reached: false,
        metrics: {
          pdf: {
            cpu: 0.11005001073746828,
            cpuInPercentage: 11.01,
            memory: 347602944,
            memoryInMegabytes: 331.5,
          },
        },
      };

      // @ts-expect-error
      await task.notify(
        savedReport,
        // @ts-expect-error
        taskInstance,
        output,
        byteSize,
        {
          ...scheduledReport,
          attributes: {
            ...scheduledReport.attributes,
            notification: {
              email: {
                ...scheduledReport.attributes.notification!.email,
                subject: 'Invalid report subject: {{',
              },
            },
          },
        },
        'default'
      );
      expect(soClient.get).not.toHaveBeenCalled();
      expect(emailNotificationService.notify).toHaveBeenCalledWith({
        contentType: 'application/pdf',
        emailParams: {
          bcc: ['test2@test.com'],
          cc: undefined,
          spaceId: 'default',
          to: ['test1@test.com'],
          subject:
            'error rendering mustache template "Invalid report subject: {{": Unclosed tag at 26',
          message: 'Your scheduled report is attached for you to download or share.',
        },
        filename: 'Test Report-2025-06-04T00:00:00.000Z.pdf',
        id: '290357209345723095',
        index: '.reporting-fantastic',
        relatedObject: {
          id: 'report-so-id',
          namespace: 'default',
          type: 'scheduled-report',
        },
        reporting: mockReporting,
      });
      expect(mockReporting.getEventTracker).toHaveBeenCalledWith(
        '290357209345723095',
        'test1',
        'test'
      );
      expect(mockEventTracker.completeNotification).toHaveBeenCalledWith({
        byteSize: 2097152,
        scheduleType: 'scheduled',
        scheduledTaskId: 'report-so-id',
      });
    });

    it('sends an email notification with template variables in subject and body', async () => {
      mockReporting.getEventTracker = jest.fn().mockReturnValue(mockEventTracker);
      const task = new RunScheduledReportTask({
        reporting: mockReporting,
        config: configType,
        logger,
      });
      const mockTaskManager = taskManagerMock.createStart();
      await task.init(mockTaskManager, emailNotificationService);
      const taskInstance = {
        id: 'task-id',
        runAt: new Date('2025-06-04T10:00:00Z'),
        params: { id: 'report-so-id', jobtype: 'test1' },
      };
      const byteSize = 2097152; // 2MB
      const output = {
        content_type: 'application/pdf',
        csv_contains_formulas: false,
        max_size_reached: false,
        metrics: {
          pdf: {
            cpu: 0.11005001073746828,
            cpuInPercentage: 11.01,
            memory: 347602944,
            memoryInMegabytes: 331.5,
          },
        },
      };

      // @ts-expect-error
      await task.notify(
        savedReport,
        // @ts-expect-error
        taskInstance,
        output,
        byteSize,
        {
          ...scheduledReport,
          attributes: {
            ...scheduledReport.attributes,
            notification: {
              email: {
                ...scheduledReport.attributes.notification!.email,
                subject: 'Scheduled Report: {{title}} - {{date}}',
                message: `
                # Your report is ready

                - title: {{title}}
                - filename: {{filename}}
                - objectType: {{objectType}}
                - date: {{date}}
                `,
              },
            },
          },
        },
        'default'
      );
      expect(soClient.get).not.toHaveBeenCalled();
      expect(emailNotificationService.notify).toHaveBeenCalledWith({
        contentType: 'application/pdf',
        emailParams: {
          bcc: ['test2@test.com'],
          cc: undefined,
          spaceId: 'default',
          to: ['test1@test.com'],
          subject: 'Scheduled Report: Test Report - 2025-06-04T10:00:00.000Z',
          message: `
                # Your report is ready

                - title: Test Report
                - filename: Test Report\\-2025\\-06\\-04T10:00:00\\.000Z\\.pdf
                - objectType: test
                - date: 2025\\-06\\-04T10:00:00\\.000Z
                `,
        },
        filename: 'Test Report-2025-06-04T10:00:00.000Z.pdf',
        id: '290357209345723095',
        index: '.reporting-fantastic',
        relatedObject: {
          id: 'report-so-id',
          namespace: 'default',
          type: 'scheduled-report',
        },
        reporting: mockReporting,
      });
      expect(mockReporting.getEventTracker).toHaveBeenCalledWith(
        '290357209345723095',
        'test1',
        'test'
      );
      expect(mockEventTracker.completeNotification).toHaveBeenCalledWith({
        byteSize: 2097152,
        scheduleType: 'scheduled',
        scheduledTaskId: 'report-so-id',
      });
    });

    it("gets the scheduled_report saved object if it's not defined", async () => {
      const task = new RunScheduledReportTask({
        reporting: mockReporting,
        config: configType,
        logger,
      });
      const mockTaskManager = taskManagerMock.createStart();
      await task.init(mockTaskManager, emailNotificationService);
      const taskInstance = {
        id: 'task-id',
        runAt: new Date('2025-06-04T00:00:00Z'),
        params: { id: 'report-so-id', jobtype: 'test1' },
      };
      const byteSize = 2097152; // 2MB
      const output = { content_type: 'application/pdf' };

      // @ts-expect-error
      await task.notify(savedReport, taskInstance, output, byteSize, undefined, 'default');
      expect(soClient.get).toHaveBeenCalled();
      expect(emailNotificationService.notify).toHaveBeenCalledWith({
        contentType: 'application/pdf',
        emailParams: {
          bcc: ['test2@test.com'],
          cc: undefined,
          message: 'Your scheduled report is attached for you to download or share.',
          spaceId: 'default',
          subject: 'Test Report-2025-06-04T00:00:00.000Z scheduled report',
          to: ['test1@test.com'],
        },
        filename: 'Test Report-2025-06-04T00:00:00.000Z.pdf',
        id: '290357209345723095',
        index: '.reporting-fantastic',
        relatedObject: {
          id: 'report-so-id',
          namespace: 'default',
          type: 'scheduled-report',
        },
        reporting: mockReporting,
      });
    });

    it('does not send an email notification if the notification is not defined', async () => {
      const task = new RunScheduledReportTask({
        reporting: mockReporting,
        config: configType,
        logger,
      });
      const mockTaskManager = taskManagerMock.createStart();
      await task.init(mockTaskManager, emailNotificationService);
      const taskInstance = {
        id: 'task-id',
        runAt: new Date('2025-06-04T00:00:00Z'),
        params: { id: 'report-so-id', jobtype: 'test1' },
      };
      const byteSize = 2097152; // 2MB
      const output = { content_type: 'application/pdf' };
      const noNotification = { ...scheduledReport, notification: undefined };

      // @ts-expect-error
      await task.notify(savedReport, taskInstance, output, byteSize, noNotification, 'default');
      expect(soClient.get).not.toHaveBeenCalled();
      expect(emailNotificationService.notify).not.toHaveBeenCalledWith();
    });

    it('logs a warning and sets the execution to warning when the report is larger than 10MB', async () => {
      mockReporting.getEventTracker = jest.fn().mockReturnValue(mockEventTracker);
      const task = new RunScheduledReportTask({
        reporting: mockReporting,
        config: configType,
        logger,
      });
      const mockTaskManager = taskManagerMock.createStart();
      await task.init(mockTaskManager, emailNotificationService);
      const taskInstance = {
        id: 'task-id',
        runAt: new Date('2025-06-04T00:00:00Z'),
        params: { id: 'report-so-id', jobtype: 'test1' },
      };
      const byteSize = 11534336; // 11MB
      const output = { content_type: 'application/pdf' };

      // @ts-expect-error
      await task.notify(savedReport, taskInstance, output, byteSize, scheduledReport, 'default');
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(emailNotificationService.notify).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        'Error sending notification for scheduled report: The report is larger than the 10MB limit.',
        { tags: [savedReport._id] }
      );
      expect(reportStore.setReportWarning).toHaveBeenCalledWith(savedReport, {
        output: { content_type: 'application/pdf', size: 11534336 },
        warning:
          'Error sending notification for scheduled report: The report is larger than the 10MB limit.',
      });
      expect(mockReporting.getEventTracker).toHaveBeenCalledWith(
        '290357209345723095',
        'test1',
        'test'
      );
      expect(mockEventTracker.failedNotification).toHaveBeenCalledWith({
        byteSize: 11534336,
        scheduleType: 'scheduled',
        scheduledTaskId: 'report-so-id',
        errorMessage:
          'Error sending notification for scheduled report: The report is larger than the 10MB limit.',
      });
    });

    it('logs a warning and sets the execution to warning when the notification service is not initialized', async () => {
      mockReporting.getEventTracker = jest.fn().mockReturnValue(mockEventTracker);
      const task = new RunScheduledReportTask({
        reporting: mockReporting,
        config: configType,
        logger,
      });
      const mockTaskManager = taskManagerMock.createStart();
      await task.init(mockTaskManager);
      const taskInstance = {
        id: 'task-id',
        runAt: new Date('2025-06-04T00:00:00Z'),
        params: { id: 'report-so-id', jobtype: 'test1' },
      };
      const byteSize = 2097152; // 2MB
      const output = { content_type: 'application/pdf' };

      // @ts-expect-error
      await task.notify(savedReport, taskInstance, output, byteSize, scheduledReport, 'default');
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(emailNotificationService.notify).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        'Error sending notification for scheduled report: Reporting notification service has not been initialized.',
        { tags: [savedReport._id] }
      );
      expect(reportStore.setReportWarning).toHaveBeenCalledWith(savedReport, {
        output: { content_type: 'application/pdf', size: 2097152 },
        warning:
          'Error sending notification for scheduled report: Reporting notification service has not been initialized.',
      });
      expect(mockReporting.getEventTracker).toHaveBeenCalledWith(
        '290357209345723095',
        'test1',
        'test'
      );
      expect(mockEventTracker.failedNotification).toHaveBeenCalledWith({
        byteSize: 2097152,
        scheduleType: 'scheduled',
        scheduledTaskId: 'report-so-id',
        errorMessage:
          'Error sending notification for scheduled report: Reporting notification service has not been initialized.',
      });
    });

    it('logs a warning and sets the execution to warning if the notification service throws an error', async () => {
      mockReporting.getEventTracker = jest.fn().mockReturnValue(mockEventTracker);
      jest
        .spyOn(emailNotificationService, 'notify')
        .mockRejectedValueOnce(new Error('This is a test error!'));
      const task = new RunScheduledReportTask({
        reporting: mockReporting,
        config: configType,
        logger,
      });
      const mockTaskManager = taskManagerMock.createStart();
      await task.init(mockTaskManager, emailNotificationService);
      const taskInstance = {
        id: 'task-id',
        runAt: new Date('2025-06-04T00:00:00Z'),
        params: { id: 'report-so-id', jobtype: 'test1' },
      };
      const byteSize = 2097152; // 2MB
      const output = { content_type: 'application/pdf' };

      // @ts-expect-error
      await task.notify(savedReport, taskInstance, output, byteSize, scheduledReport, 'default');
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(emailNotificationService.notify).toHaveBeenCalledWith({
        contentType: 'application/pdf',
        emailParams: {
          bcc: ['test2@test.com'],
          cc: undefined,
          message: 'Your scheduled report is attached for you to download or share.',
          spaceId: 'default',
          subject: 'Test Report-2025-06-04T00:00:00.000Z scheduled report',
          to: ['test1@test.com'],
        },
        filename: 'Test Report-2025-06-04T00:00:00.000Z.pdf',
        id: '290357209345723095',
        index: '.reporting-fantastic',
        relatedObject: {
          id: 'report-so-id',
          namespace: 'default',
          type: 'scheduled-report',
        },
        reporting: mockReporting,
      });
      expect(logger.warn).toHaveBeenCalledWith(
        'Error sending notification for scheduled report: This is a test error!',
        { tags: [savedReport._id] }
      );
      expect(reportStore.setReportWarning).toHaveBeenCalledWith(savedReport, {
        output: { content_type: 'application/pdf', size: 2097152 },
        warning: 'Error sending notification for scheduled report: This is a test error!',
      });
      expect(mockReporting.getEventTracker).toHaveBeenCalledWith(
        '290357209345723095',
        'test1',
        'test'
      );
      expect(mockEventTracker.failedNotification).toHaveBeenCalledWith({
        byteSize: 2097152,
        scheduleType: 'scheduled',
        scheduledTaskId: 'report-so-id',
        errorMessage: 'Error sending notification for scheduled report: This is a test error!',
      });
    });

    it('logs an error if there is an error thrown setting execution to warning', async () => {
      jest
        .spyOn(reportStore, 'setReportWarning')
        .mockRejectedValueOnce('Error setting status to warning');
      const task = new RunScheduledReportTask({
        reporting: mockReporting,
        config: configType,
        logger,
      });
      const mockTaskManager = taskManagerMock.createStart();
      await task.init(mockTaskManager, emailNotificationService);
      const taskInstance = {
        id: 'task-id',
        runAt: new Date('2025-06-04T00:00:00Z'),
        params: { id: 'report-so-id', jobtype: 'test1' },
      };
      const byteSize = 11534336; // 11MB
      const output = { content_type: 'application/pdf' };

      // @ts-expect-error
      await task.notify(savedReport, taskInstance, output, byteSize, scheduledReport, 'default');
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(emailNotificationService.notify).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalled();
    });
  });
});
