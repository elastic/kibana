/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { metrics } from '@opentelemetry/api';
import { MeterProvider, MetricReader } from '@opentelemetry/sdk-metrics';
import { v4 as uuidv4 } from 'uuid';
import type { ConcreteTaskInstance } from '../task';
import { TaskCost, TaskStatus } from '../task';
import { asTaskClaimEvent, asTaskRunEvent, TaskPersistence } from '../task_events';
import { asErr, asOk } from '../lib/result_type';
import { TaskRunResult } from '../task_running';
import { TaskTypeDictionary } from '../task_type_dictionary';
import { mockLogger } from '../test_utils';

type CapacityTelemetry = typeof import('./capacity_telemetry');

class TestMetricReader extends MetricReader {
  protected async onForceFlush(): Promise<void> {}
  protected async onShutdown(): Promise<void> {}
}

describe('capacity telemetry', () => {
  let reader: TestMetricReader;
  let provider: MeterProvider;
  let telemetry: CapacityTelemetry;

  const collect = async () => {
    const { resourceMetrics } = await reader.collect();
    const scope = resourceMetrics.scopeMetrics.find(
      ({ scope: { name } }) => name === 'kibana.task_manager'
    );
    return new Map(
      (scope?.metrics ?? []).map(({ descriptor, dataPoints }) => [
        descriptor.name,
        dataPoints.map(({ attributes, value }) => ({ attributes, value })),
      ])
    );
  };

  beforeEach(() => {
    metrics.disable();
    reader = new TestMetricReader();
    provider = new MeterProvider({ readers: [reader] });
    metrics.setGlobalMeterProvider(provider);
    // the instruments are created when the module loads, so load it after the provider is set
    jest.isolateModules(() => {
      telemetry = jest.requireActual('./capacity_telemetry');
    });
  });

  afterEach(async () => {
    metrics.disable();
    await provider.shutdown();
  });

  describe('TaskManagerCapacityMetrics', () => {
    const providers = (configured: number, effective: number) => ({
      getConfiguredCapacity: jest.fn(() => configured),
      getEffectiveCapacity: jest.fn(() => effective),
    });

    const gauges = async () => {
      const collected = await collect();
      return {
        configured: collected.get('kibana.task_manager.capacity.configured'),
        effective: collected.get('kibana.task_manager.capacity.effective'),
      };
    };

    test('observes the capacity from its providers', async () => {
      const capacityMetrics = new telemetry.TaskManagerCapacityMetrics(providers(20, 16));

      expect(await gauges()).toEqual({
        configured: [{ attributes: {}, value: 20 }],
        effective: [{ attributes: {}, value: 16 }],
      });

      capacityMetrics.stop();
    });

    test('observes each instance until it is stopped', async () => {
      const first = providers(20, 16);
      const second = providers(40, 40);
      const firstMetrics = new telemetry.TaskManagerCapacityMetrics(first);
      const secondMetrics = new telemetry.TaskManagerCapacityMetrics(second);

      await collect();

      expect(first.getConfiguredCapacity).toHaveBeenCalledTimes(1);
      expect(second.getConfiguredCapacity).toHaveBeenCalledTimes(1);

      secondMetrics.stop();

      expect(await gauges()).toEqual({
        configured: [{ attributes: {}, value: 20 }],
        effective: [{ attributes: {}, value: 16 }],
      });
      expect(first.getConfiguredCapacity).toHaveBeenCalledTimes(2);
      expect(second.getConfiguredCapacity).toHaveBeenCalledTimes(1);

      firstMetrics.stop();
      await collect();

      expect(first.getConfiguredCapacity).toHaveBeenCalledTimes(2);
      expect(second.getConfiguredCapacity).toHaveBeenCalledTimes(1);
    });
  });

  describe('recordTaskRun', () => {
    const definitions = new TaskTypeDictionary(mockLogger());
    definitions.registerTaskDefinitions({
      normalTask: { title: 'normalTask', createTaskRunner: jest.fn() },
      largeTask: { title: 'largeTask', cost: TaskCost.Large, createTaskRunner: jest.fn() },
    });

    const timing = { start: 0, stop: 5000 };

    const mockTask = (taskType: string, cost?: ConcreteTaskInstance['cost']) =>
      ({
        id: uuidv4(),
        attempts: 0,
        status: TaskStatus.Running,
        version: '123',
        runAt: new Date(),
        scheduledAt: new Date(),
        startedAt: new Date(),
        retryAt: null,
        state: {},
        taskType,
        params: {},
        ownerId: null,
        traceparent: '',
        cost,
      }) as ConcreteTaskInstance;

    const ranTask = (task: ConcreteTaskInstance) => ({
      task,
      persistence: TaskPersistence.NonRecurring,
      result: TaskRunResult.Success,
      isExpired: false,
    });

    const recorded = async () => {
      const collected = await collect();
      return {
        runs: collected.get('kibana.task_manager.task_run.completed.count'),
        slotTime: collected.get('kibana.task_manager.task_run.slot_time'),
      };
    };

    test('a normal task counts one run and adds its duration in seconds', async () => {
      const task = mockTask('normalTask');
      telemetry.recordTaskRun(asTaskRunEvent(task.id, asOk(ranTask(task)), timing), definitions);

      expect(await recorded()).toEqual({
        runs: [{ attributes: { 'task.type': 'normalTask' }, value: 1 }],
        slotTime: [{ attributes: { 'task.type': 'normalTask' }, value: 5 }],
      });
    });

    test('sums repeated runs of the same task type', async () => {
      const task = mockTask('normalTask');
      telemetry.recordTaskRun(asTaskRunEvent(task.id, asOk(ranTask(task)), timing), definitions);
      telemetry.recordTaskRun(asTaskRunEvent(task.id, asOk(ranTask(task)), timing), definitions);

      expect(await recorded()).toEqual({
        runs: [{ attributes: { 'task.type': 'normalTask' }, value: 2 }],
        slotTime: [{ attributes: { 'task.type': 'normalTask' }, value: 10 }],
      });
    });

    test('a large task adds twice its duration in seconds', async () => {
      const task = mockTask('largeTask');
      telemetry.recordTaskRun(asTaskRunEvent(task.id, asOk(ranTask(task)), timing), definitions);

      expect((await recorded()).slotTime).toEqual([
        { attributes: { 'task.type': 'largeTask' }, value: 10 },
      ]);
    });

    test('a per-instance cost overrides the definition cost', async () => {
      const task = mockTask('normalTask', TaskCost.Tiny);
      telemetry.recordTaskRun(asTaskRunEvent(task.id, asOk(ranTask(task)), timing), definitions);

      expect((await recorded()).slotTime).toEqual([
        { attributes: { 'task.type': 'normalTask' }, value: 2.5 },
      ]);
    });

    test('failed runs are counted in both', async () => {
      const task = mockTask('largeTask');
      telemetry.recordTaskRun(
        asTaskRunEvent(task.id, asErr({ ...ranTask(task), error: new Error('boom') }), timing),
        definitions
      );

      expect(await recorded()).toEqual({
        runs: [{ attributes: { 'task.type': 'largeTask' }, value: 1 }],
        slotTime: [{ attributes: { 'task.type': 'largeTask' }, value: 10 }],
      });
    });

    test('task run events without timing are ignored', async () => {
      const task = mockTask('normalTask');
      telemetry.recordTaskRun(asTaskRunEvent(task.id, asOk(ranTask(task))), definitions);

      expect(await recorded()).toEqual({ runs: undefined, slotTime: undefined });
    });

    test('other event types are ignored', async () => {
      const task = mockTask('normalTask');
      telemetry.recordTaskRun(asTaskClaimEvent(task.id, asOk(task), timing), definitions);

      expect(await recorded()).toEqual({ runs: undefined, slotTime: undefined });
    });
  });
});
