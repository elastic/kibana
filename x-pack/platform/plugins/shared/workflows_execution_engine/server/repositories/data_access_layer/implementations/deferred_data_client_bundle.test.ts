/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { DeferredDataClientBundle } from './deferred_data_client_bundle';
import {
  EntityPairDataClientBundle,
  type EntityPairDataClientBundleDeps,
} from './entity_pair_data_client_bundle';
import { ExecutionsIoEntityLifecycle } from './executions_io/executions_io_entity_lifecycle';
import { WorkflowExecutionStorageStoppedError } from './workflow_execution_storage_stopped_error';
import { createMockStepDataClient, createMockWorkflowDataClient } from '../mocks';
import type { ExecutionStorageSource, StepExecutionsDataClient } from '../types';

jest.mock('./entity_pair_data_client_bundle');
jest.mock('./executions_io/executions_io_entity_lifecycle');

const MockPairBundle = EntityPairDataClientBundle as jest.MockedClass<
  typeof EntityPairDataClientBundle
>;
const MockIoLifecycle = ExecutionsIoEntityLifecycle as jest.MockedClass<
  typeof ExecutionsIoEntityLifecycle
>;

const createIoClient = () => ({
  getByIds: jest.fn().mockResolvedValue({ items: [], missing: [] }),
  bulkCreate: jest.fn().mockResolvedValue({ items: [], errors: false }),
});

const flushMicrotasks = async () => {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
};

describe('DeferredDataClientBundle', () => {
  let innerBundle: {
    initSetup: jest.Mock;
    initStart: jest.Mock;
    stop: jest.Mock;
    createWorkflowDataClient: jest.Mock;
    createStepDataClient: jest.Mock;
  };
  let registeredDataStreamBundle: {
    initSetup: jest.Mock;
    initStart: jest.Mock;
    stop: jest.Mock;
    createWorkflowDataClient: jest.Mock;
    createStepDataClient: jest.Mock;
  };
  let io: {
    initSetup: jest.Mock;
    initStart: jest.Mock;
    stop: jest.Mock;
    createClient: jest.Mock;
  };
  let coreSetup: ReturnType<typeof coreMock.createSetup>;
  let coreStart: ReturnType<typeof coreMock.createStart>;
  let bundle: DeferredDataClientBundle;

  beforeEach(() => {
    io = {
      initSetup: jest.fn().mockResolvedValue(undefined),
      initStart: jest.fn().mockResolvedValue(undefined),
      stop: jest.fn().mockResolvedValue(undefined),
      createClient: jest.fn().mockReturnValue(createIoClient()),
    };
    MockIoLifecycle.mockImplementation(() => io as unknown as ExecutionsIoEntityLifecycle);
    innerBundle = {
      initSetup: jest.fn().mockResolvedValue(undefined),
      initStart: jest.fn().mockResolvedValue(undefined),
      stop: jest.fn().mockResolvedValue(undefined),
      createWorkflowDataClient: jest.fn().mockReturnValue(createMockWorkflowDataClient()),
      createStepDataClient: jest.fn().mockReturnValue(createMockStepDataClient()),
    };
    registeredDataStreamBundle = {
      initSetup: jest.fn().mockResolvedValue(undefined),
      initStart: jest.fn().mockResolvedValue(undefined),
      stop: jest.fn().mockResolvedValue(undefined),
      createWorkflowDataClient: jest.fn().mockReturnValue(createMockWorkflowDataClient()),
      createStepDataClient: jest.fn().mockReturnValue(createMockStepDataClient()),
    };

    MockPairBundle.mockImplementation(
      (source: ExecutionStorageSource, _deps: EntityPairDataClientBundleDeps) =>
        (source === 'data_stream'
          ? registeredDataStreamBundle
          : innerBundle) as unknown as EntityPairDataClientBundle
    );

    coreSetup = coreMock.createSetup();
    coreStart = coreMock.createStart();

    bundle = new DeferredDataClientBundle({
      source: 'plain_index',
      dataRetention: '90d',
      logger: loggerMock.create(),
    });
  });

  describe('initSetup', () => {
    it('registers both backends and IO once when the configured source is plain_index', async () => {
      await bundle.initSetup(coreSetup);
      await bundle.initSetup(coreSetup);

      expect(innerBundle.initSetup).toHaveBeenCalledTimes(1);
      expect(innerBundle.initSetup).toHaveBeenCalledWith(coreSetup);
      expect(registeredDataStreamBundle.initSetup).toHaveBeenCalledTimes(1);
      expect(registeredDataStreamBundle.initSetup).toHaveBeenCalledWith(coreSetup);
      expect(io.initSetup).toHaveBeenCalledTimes(1);
      expect(io.initSetup).toHaveBeenCalledWith(coreSetup);
    });
  });

  describe('initStart', () => {
    it('throws synchronously if initSetup was not called first', () => {
      expect(() => bundle.initStart(coreStart)).toThrow('initSetup must be called first');
    });

    it('is idempotent — active storage and IO start only once', async () => {
      await bundle.initSetup(coreSetup);
      await bundle.initStart(coreStart);
      await bundle.initStart(coreStart);
      expect(innerBundle.initStart).toHaveBeenCalledTimes(1);
      expect(io.initStart).toHaveBeenCalledTimes(1);
      expect(registeredDataStreamBundle.initStart).not.toHaveBeenCalled();
    });

    it('chains inner initStart only after setupPromise resolves', async () => {
      let resolveSetup!: () => void;
      innerBundle.initSetup.mockReturnValue(
        new Promise<void>((resolve) => {
          resolveSetup = resolve;
        })
      );

      void bundle.initSetup(coreSetup);
      const startPromise = bundle.initStart(coreStart);

      expect(innerBundle.initStart).not.toHaveBeenCalled();
      expect(io.initStart).not.toHaveBeenCalled();

      resolveSetup();
      await startPromise;

      expect(innerBundle.initStart).toHaveBeenCalledWith(coreStart);
      expect(io.initStart).toHaveBeenCalledWith(coreStart);
    });
  });

  describe('stop', () => {
    it('stops the active storage and the IO client', async () => {
      await bundle.stop();
      expect(innerBundle.stop).toHaveBeenCalledTimes(1);
      expect(io.stop).toHaveBeenCalledTimes(1);
    });

    it('waits for an in-flight bulkCreate before closing storage', async () => {
      const ioClient = createIoClient();
      let resolveCreate!: (value: { items: []; errors: false }) => void;
      ioClient.bulkCreate.mockReturnValue(
        new Promise((resolve) => {
          resolveCreate = resolve;
        })
      );
      io.createClient.mockReturnValue(ioClient);

      await bundle.initSetup(coreSetup);
      await bundle.initStart(coreStart);
      const client = bundle.createIoDataClient();
      const write = client.bulkCreate({ documents: [] });

      const stopPromise = bundle.stop();
      await flushMicrotasks();

      expect(io.stop).not.toHaveBeenCalled();
      expect(innerBundle.stop).not.toHaveBeenCalled();

      resolveCreate({ items: [], errors: false });
      await write;
      await stopPromise;

      expect(io.stop).toHaveBeenCalledTimes(1);
      expect(innerBundle.stop).toHaveBeenCalledTimes(1);
    });

    it('resolves after the drain timeout when a write hangs', async () => {
      const logger = loggerMock.create();
      const timingBundle = new DeferredDataClientBundle({
        source: 'plain_index',
        dataRetention: '90d',
        logger,
        drainTimeoutMs: 20,
      });
      const ioClient = createIoClient();
      let resolveCreate!: (value: { items: []; errors: false }) => void;
      ioClient.bulkCreate.mockReturnValue(
        new Promise((resolve) => {
          resolveCreate = resolve;
        })
      );
      io.createClient.mockReturnValue(ioClient);

      await timingBundle.initSetup(coreSetup);
      await timingBundle.initStart(coreStart);
      const write = timingBundle.createIoDataClient().bulkCreate({ documents: [] });

      await timingBundle.stop();

      expect(logger.warn).toHaveBeenCalledWith(
        'Stopping workflow execution storage with 1 operation(s) still in flight'
      );
      expect(io.stop).toHaveBeenCalledTimes(1);

      resolveCreate({ items: [], errors: false });
      await write;
    });

    it('lets an in-flight IO write call the step client after shutdown starts', async () => {
      const stepClient = createMockStepDataClient();
      stepClient.getByIds.mockResolvedValue({ items: [], missing: [] });
      stepClient.bulk.mockResolvedValue({ items: [], errors: false });
      innerBundle.createStepDataClient.mockReturnValue(stepClient);

      const stepExecutionsDataClient = (
        MockIoLifecycle.mock.calls.at(-1)?.[0] as unknown as {
          stepExecutionsDataClient: () => StepExecutionsDataClient;
        }
      ).stepExecutionsDataClient;

      let releaseStepCalls!: () => void;
      const stepCalls = new Promise<void>((resolve) => {
        releaseStepCalls = resolve;
      });
      const ioClient = createIoClient();
      ioClient.bulkCreate.mockImplementation(async () => {
        await stepCalls;
        const steps = stepExecutionsDataClient();
        await steps.getByIds(['step-1'], { sourceIncludes: ['id'] });
        await steps.bulk({ refresh: false, items: [] });
        return { items: [], errors: false };
      });
      io.createClient.mockReturnValue(ioClient);

      await bundle.initSetup(coreSetup);
      await bundle.initStart(coreStart);
      const write = bundle.createIoDataClient().bulkCreate({ documents: [] });
      await flushMicrotasks();

      const stopPromise = bundle.stop();
      await flushMicrotasks();
      expect(io.stop).not.toHaveBeenCalled();

      releaseStepCalls();
      await expect(write).resolves.toEqual({ items: [], errors: false });
      await stopPromise;

      expect(stepClient.getByIds).toHaveBeenCalledWith(['step-1'], { sourceIncludes: ['id'] });
      expect(stepClient.bulk).toHaveBeenCalledWith({ refresh: false, items: [] });
    });

    it('rejects a call waiting for startup without waiting out the drain', async () => {
      innerBundle.initStart.mockReturnValue(new Promise(() => {}));
      io.initStart.mockReturnValue(new Promise(() => {}));
      await bundle.initSetup(coreSetup);
      void bundle.initStart(coreStart);

      const search = bundle.createWorkflowDataClient().search({ query: { match_all: {} } });
      const startedAt = Date.now();
      const stopPromise = bundle.stop();

      await expect(search).rejects.toBeInstanceOf(WorkflowExecutionStorageStoppedError);
      await stopPromise;
      expect(Date.now() - startedAt).toBeLessThan(1_000);
    });
  });

  describe('createWorkflowDataClient', () => {
    it('throws if called before initStart', async () => {
      await bundle.initSetup(coreSetup);
      expect(() => bundle.createWorkflowDataClient()).toThrow(
        'initStart must be called before creating data clients'
      );
    });

    it('returns a new instance on each call so version cache is not shared across executions', async () => {
      await bundle.initSetup(coreSetup);
      void bundle.initStart(coreStart);

      expect(bundle.createWorkflowDataClient()).not.toBe(bundle.createWorkflowDataClient());
    });

    it('queues operations until initStart completes', async () => {
      let resolveSetup!: () => void;
      innerBundle.initSetup.mockReturnValue(
        new Promise<void>((resolve) => {
          resolveSetup = resolve;
        })
      );

      const innerClient = createMockWorkflowDataClient();
      innerClient.search.mockResolvedValue({ hits: { hits: [] } } as never);
      innerBundle.createWorkflowDataClient.mockReturnValue(innerClient);

      void bundle.initSetup(coreSetup);
      void bundle.initStart(coreStart);

      const client = bundle.createWorkflowDataClient();
      const searchPromise = client.search({ query: { match_all: {} } });

      expect(innerClient.search).not.toHaveBeenCalled();

      resolveSetup();
      await searchPromise;

      expect(innerClient.search).toHaveBeenCalledWith({ query: { match_all: {} } });
    });

    it('creates the inner client only once regardless of how many operations run', async () => {
      const innerClient = createMockWorkflowDataClient();
      innerClient.search.mockResolvedValue({ hits: { hits: [] } } as never);
      innerBundle.createWorkflowDataClient.mockReturnValue(innerClient);

      await bundle.initSetup(coreSetup);
      await bundle.initStart(coreStart);

      const client = bundle.createWorkflowDataClient();
      await client.search({ query: { match_all: {} } });
      await client.search({ query: { match_all: {} } });

      expect(innerBundle.createWorkflowDataClient).toHaveBeenCalledTimes(1);
    });

    it('creates a distinct inner client for each returned instance', async () => {
      innerBundle.createWorkflowDataClient
        .mockReturnValueOnce(createMockWorkflowDataClient())
        .mockReturnValueOnce(createMockWorkflowDataClient());

      await bundle.initSetup(coreSetup);
      await bundle.initStart(coreStart);

      const first = bundle.createWorkflowDataClient();
      const second = bundle.createWorkflowDataClient();
      await first.search({ query: { match_all: {} } });
      await second.search({ query: { match_all: {} } });

      expect(innerBundle.createWorkflowDataClient).toHaveBeenCalledTimes(2);
    });

    it('delegates all methods to the inner client', async () => {
      const innerClient = createMockWorkflowDataClient();
      innerClient.search.mockResolvedValue({ hits: { hits: [] } } as never);
      innerClient.count.mockResolvedValue({ count: 3 } as never);
      innerClient.bulk.mockResolvedValue({ items: [], errors: false });
      innerBundle.createWorkflowDataClient.mockReturnValue(innerClient);

      await bundle.initSetup(coreSetup);
      await bundle.initStart(coreStart);

      const client = bundle.createWorkflowDataClient();

      await client.search({ query: { match_all: {} } });
      await client.count({ query: { match_all: {} } });
      await client.bulk({ items: [] });

      expect(innerClient.search).toHaveBeenCalledWith({ query: { match_all: {} } });
      expect(innerClient.count).toHaveBeenCalledWith({ query: { match_all: {} } });
      expect(innerClient.bulk).toHaveBeenCalledWith({ items: [] });
    });
  });

  describe('createStepDataClient', () => {
    it('throws if called before initStart', async () => {
      await bundle.initSetup(coreSetup);
      expect(() => bundle.createStepDataClient()).toThrow(
        'initStart must be called before creating data clients'
      );
    });

    it('returns a new instance on each call so version cache is not shared across executions', async () => {
      await bundle.initSetup(coreSetup);
      void bundle.initStart(coreStart);

      expect(bundle.createStepDataClient()).not.toBe(bundle.createStepDataClient());
    });

    it('queues operations until initStart completes', async () => {
      let resolveSetup!: () => void;
      innerBundle.initSetup.mockReturnValue(
        new Promise<void>((resolve) => {
          resolveSetup = resolve;
        })
      );

      const innerClient = createMockStepDataClient();
      innerClient.search.mockResolvedValue({ hits: { hits: [] } } as never);
      innerBundle.createStepDataClient.mockReturnValue(innerClient);

      void bundle.initSetup(coreSetup);
      void bundle.initStart(coreStart);

      const client = bundle.createStepDataClient();
      const searchPromise = client.search({ query: { match_all: {} } });

      expect(innerClient.search).not.toHaveBeenCalled();

      resolveSetup();
      await searchPromise;

      expect(innerClient.search).toHaveBeenCalledWith({ query: { match_all: {} } });
    });
  });

  describe('createIoDataClient', () => {
    it('throws if called before initStart', async () => {
      await bundle.initSetup(coreSetup);
      expect(() => bundle.createIoDataClient()).toThrow(
        'initStart must be called before creating data clients'
      );
    });

    it('keeps the same IO client across a storage switch', async () => {
      const ioClient = createIoClient();
      io.createClient.mockReturnValue(ioClient);

      await bundle.initSetup(coreSetup);
      await bundle.initStart(coreStart);

      const client = bundle.createIoDataClient();
      await client.getByIds(['a']);
      await bundle.switchSource('data_stream');
      await client.getByIds(['b']);

      expect(io.createClient).toHaveBeenCalledTimes(1);
      expect(io.initSetup).toHaveBeenCalledTimes(1);
      expect(io.initStart).toHaveBeenCalledTimes(1);
      expect(io.stop).not.toHaveBeenCalled();
      expect(ioClient.getByIds).toHaveBeenCalledTimes(2);
    });

    it('rejects with WorkflowExecutionStorageStoppedError after stop', async () => {
      io.createClient.mockReturnValue(createIoClient());
      await bundle.initSetup(coreSetup);
      await bundle.initStart(coreStart);
      const client = bundle.createIoDataClient();

      await bundle.stop();

      await expect(client.bulkCreate({ documents: [] })).rejects.toBeInstanceOf(
        WorkflowExecutionStorageStoppedError
      );
    });
  });

  describe('switchSource', () => {
    const createInnerBundle = () => ({
      initSetup: jest.fn().mockResolvedValue(undefined),
      initStart: jest.fn().mockResolvedValue(undefined),
      stop: jest.fn().mockResolvedValue(undefined),
      createWorkflowDataClient: jest.fn().mockReturnValue(createMockWorkflowDataClient()),
      createStepDataClient: jest.fn().mockReturnValue(createMockStepDataClient()),
    });

    it('does not build another bundle when the source is unchanged', async () => {
      MockPairBundle.mockClear();
      MockIoLifecycle.mockClear();

      await bundle.switchSource('plain_index');

      expect(MockPairBundle).not.toHaveBeenCalled();
      expect(MockIoLifecycle).not.toHaveBeenCalled();
      expect(innerBundle.stop).not.toHaveBeenCalled();
      expect(io.stop).not.toHaveBeenCalled();
    });

    it('initializes the new bundle and serves the next call from it', async () => {
      const plainClient = createMockWorkflowDataClient();
      plainClient.search.mockResolvedValue({ hits: { hits: [] } } as never);
      innerBundle.createWorkflowDataClient.mockReturnValue(plainClient);

      const streamClient = createMockWorkflowDataClient();
      streamClient.search.mockResolvedValue({ hits: { hits: [] } } as never);
      const dataStreamBundle = createInnerBundle();
      dataStreamBundle.createWorkflowDataClient.mockReturnValue(streamClient);
      MockPairBundle.mockImplementation(
        (source: ExecutionStorageSource, _deps: EntityPairDataClientBundleDeps) =>
          (source === 'data_stream'
            ? dataStreamBundle
            : innerBundle) as unknown as EntityPairDataClientBundle
      );

      await bundle.initSetup(coreSetup);
      dataStreamBundle.initSetup.mockClear();
      await bundle.initStart(coreStart);

      const client = bundle.createWorkflowDataClient();
      await client.search({ query: { match_all: {} } });

      await bundle.switchSource('data_stream');
      await client.search({ query: { match_all: {} } });

      expect(dataStreamBundle.initSetup).not.toHaveBeenCalled();
      expect(dataStreamBundle.initStart).toHaveBeenCalledWith(coreStart);
      expect(innerBundle.stop).toHaveBeenCalledTimes(1);
      expect(plainClient.search).toHaveBeenCalledTimes(1);
      expect(streamClient.search).toHaveBeenCalledTimes(1);
    });

    it('runs a second switch only after the first settles', async () => {
      let resolveDataStreamStart!: () => void;
      const dataStreamBundle = createInnerBundle();
      dataStreamBundle.initStart.mockReturnValue(
        new Promise<void>((resolve) => {
          resolveDataStreamStart = resolve;
        })
      );
      MockPairBundle.mockImplementation(
        (source: ExecutionStorageSource, _deps: EntityPairDataClientBundleDeps) =>
          (source === 'data_stream'
            ? dataStreamBundle
            : innerBundle) as unknown as EntityPairDataClientBundle
      );

      await bundle.initSetup(coreSetup);
      await bundle.initStart(coreStart);

      const secondPlainBundle = createInnerBundle();
      MockPairBundle.mockImplementation(
        (source: ExecutionStorageSource, _deps: EntityPairDataClientBundleDeps) =>
          (source === 'data_stream'
            ? dataStreamBundle
            : secondPlainBundle) as unknown as EntityPairDataClientBundle
      );

      const firstSwitch = bundle.switchSource('data_stream');
      const secondSwitch = bundle.switchSource('plain_index');
      await flushMicrotasks();

      expect(dataStreamBundle.initStart).toHaveBeenCalledTimes(1);
      expect(secondPlainBundle.initStart).not.toHaveBeenCalled();

      resolveDataStreamStart();
      await firstSwitch;
      await secondSwitch;

      expect(secondPlainBundle.initSetup).not.toHaveBeenCalled();
      expect(secondPlainBundle.initStart).toHaveBeenCalledWith(coreStart);
      expect(dataStreamBundle.stop).toHaveBeenCalledTimes(1);
    });

    it('serves the replacement when the original init is aborted at startup', async () => {
      let rejectOriginalStart!: (error: Error) => void;
      innerBundle.initStart.mockReturnValue(
        new Promise((_resolve, reject) => {
          rejectOriginalStart = reject;
        })
      );
      innerBundle.stop.mockImplementation(() => {
        rejectOriginalStart(new Error('Index initialization aborted: plugin stopped'));
        return Promise.resolve();
      });

      const streamClient = createMockWorkflowDataClient();
      streamClient.search.mockResolvedValue({ hits: { hits: [] } } as never);
      const dataStreamBundle = createInnerBundle();
      dataStreamBundle.createWorkflowDataClient.mockReturnValue(streamClient);
      MockPairBundle.mockImplementation(
        (source: ExecutionStorageSource, _deps: EntityPairDataClientBundleDeps) =>
          (source === 'data_stream'
            ? dataStreamBundle
            : innerBundle) as unknown as EntityPairDataClientBundle
      );

      await bundle.initSetup(coreSetup);
      const startPromise = bundle.initStart(coreStart);
      const startResult = startPromise.then(
        () => 'resolved',
        () => 'rejected'
      );
      const client = bundle.createWorkflowDataClient();

      await bundle.switchSource('data_stream');

      await expect(startResult).resolves.toBe('rejected');
      await client.search({ query: { match_all: {} } });

      expect(streamClient.search).toHaveBeenCalledWith({ query: { match_all: {} } });
    });

    it('serves the current backend while the next one is still initializing', async () => {
      const plainClient = createMockWorkflowDataClient();
      plainClient.search.mockResolvedValue({ hits: { hits: [] } } as never);
      innerBundle.createWorkflowDataClient.mockReturnValue(plainClient);

      let resolveNextStart!: () => void;
      const streamClient = createMockWorkflowDataClient();
      streamClient.search.mockResolvedValue({ hits: { hits: [] } } as never);
      const dataStreamBundle = createInnerBundle();
      dataStreamBundle.createWorkflowDataClient.mockReturnValue(streamClient);
      dataStreamBundle.initStart.mockReturnValue(
        new Promise<void>((resolve) => {
          resolveNextStart = resolve;
        })
      );
      MockPairBundle.mockImplementation(
        (source: ExecutionStorageSource, _deps: EntityPairDataClientBundleDeps) =>
          (source === 'data_stream'
            ? dataStreamBundle
            : innerBundle) as unknown as EntityPairDataClientBundle
      );

      await bundle.initSetup(coreSetup);
      await bundle.initStart(coreStart);
      const client = bundle.createWorkflowDataClient();

      const switching = bundle.switchSource('data_stream');
      await flushMicrotasks();
      await client.search({ query: { match_all: {} } });

      expect(plainClient.search).toHaveBeenCalledTimes(1);
      expect(streamClient.search).not.toHaveBeenCalled();

      resolveNextStart();
      await switching;
      await client.search({ query: { match_all: {} } });

      expect(streamClient.search).toHaveBeenCalledTimes(1);
    });

    it('stops an initializing backend without waiting for it, and does not make it active', async () => {
      const plainClient = createMockWorkflowDataClient();
      plainClient.search.mockResolvedValue({ hits: { hits: [] } } as never);
      innerBundle.createWorkflowDataClient.mockReturnValue(plainClient);

      let resolveNextStart!: () => void;
      const streamClient = createMockWorkflowDataClient();
      streamClient.search.mockResolvedValue({ hits: { hits: [] } } as never);
      const dataStreamBundle = createInnerBundle();
      dataStreamBundle.createWorkflowDataClient.mockReturnValue(streamClient);
      dataStreamBundle.initStart.mockReturnValue(
        new Promise<void>((resolve) => {
          resolveNextStart = resolve;
        })
      );
      MockPairBundle.mockImplementation(
        (source: ExecutionStorageSource, _deps: EntityPairDataClientBundleDeps) =>
          (source === 'data_stream'
            ? dataStreamBundle
            : innerBundle) as unknown as EntityPairDataClientBundle
      );

      await bundle.initSetup(coreSetup);
      await bundle.initStart(coreStart);
      const client = bundle.createWorkflowDataClient();

      const switching = bundle.switchSource('data_stream');
      await flushMicrotasks();

      await bundle.stop();

      expect(dataStreamBundle.stop).toHaveBeenCalledTimes(1);
      expect(dataStreamBundle.initStart.mock.invocationCallOrder[0]).toBeLessThan(
        dataStreamBundle.stop.mock.invocationCallOrder[0]
      );

      resolveNextStart();
      await switching;

      await expect(client.search({ query: { match_all: {} } })).rejects.toThrow(
        'Workflow execution storage has stopped'
      );
      expect(streamClient.search).not.toHaveBeenCalled();
      expect(plainClient.search).not.toHaveBeenCalled();
    });

    it('starts a returning data_stream bundle without registering it again', async () => {
      const returning = new DeferredDataClientBundle({
        source: 'data_stream',
        dataRetention: '90d',
        logger: loggerMock.create(),
      });

      await returning.initSetup(coreSetup);
      await returning.initStart(coreStart);
      await returning.switchSource('plain_index');
      await returning.switchSource('data_stream');

      expect(registeredDataStreamBundle.initSetup).toHaveBeenCalledTimes(1);
      expect(registeredDataStreamBundle.initSetup).toHaveBeenCalledWith(coreSetup);
      expect(registeredDataStreamBundle.initStart).toHaveBeenCalledTimes(2);
      expect(registeredDataStreamBundle.initStart).toHaveBeenCalledWith(coreStart);
    });
  });
});
