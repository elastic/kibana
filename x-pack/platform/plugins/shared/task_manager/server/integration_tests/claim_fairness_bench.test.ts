/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// PoC benchmark for per task type fairness when claiming. Skipped unless CLAIM_FAIRNESS_BENCH=1.
//
//   CLAIM_FAIRNESS_BENCH=1 CLAIM_FAIRNESS_MODE=type_guarantee \
//     node scripts/jest_integration x-pack/platform/plugins/shared/task_manager/server/integration_tests/claim_fairness_bench.test.ts
//
// CLAIM_FAIRNESS_MODE: none (default, today's claim order), type_guarantee, type_guarantee_capped
//   or type_equal_share. One mode per run, because the claimer keeps module level state.
// CLAIM_FAIRNESS_SCENARIOS: comma separated list, default 1,2,3,4,5.
// CLAIM_FAIRNESS_OUTPUT: result directory, default ~/tm-claim-fairness-results.

import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { v4 as uuidV4 } from 'uuid';
import type { TestElasticsearchUtils, TestKibanaUtils } from '@kbn/core-test-helpers-kbn-server';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { ConcreteTaskInstance } from '../task';
import { TaskStatus } from '../task';
import type { TaskClaimingOpts } from '../queries/task_claiming';
import { TaskStore } from '../task_store';
import { injectTaskBulk, setupTestServers } from './lib';

const BENCH = process.env.CLAIM_FAIRNESS_BENCH === '1';
const MODE = process.env.CLAIM_FAIRNESS_MODE ?? 'none';
const SCENARIOS = (process.env.CLAIM_FAIRNESS_SCENARIOS ?? '1,2,3,4,5').split(',');
const OUTPUT =
  process.env.CLAIM_FAIRNESS_OUTPUT ?? path.join(os.homedir(), 'tm-claim-fairness-results');

const TASK_INDEX = '.kibana_task_manager';
const TYPE_PREFIX = '_fair_';
const CAPACITY = 10;
const POLL_INTERVAL = 500;

const numbered = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, i) => `${prefix}${String(i + 1).padStart(2, '0')}`);
const mockBenchTypeNames = [
  'X',
  'Y',
  'Z',
  'W',
  'P',
  'A',
  ...numbered('S', 11),
  ...numbered('R', 8),
  ...numbered('T', 50),
];

interface BenchRun {
  type: string;
  id: string;
  // when the task became due: its scheduledAt, set to the due time when the task was claimed
  dueAt: number;
  startedAt: number;
  durationMs: number;
}

// state shared with the task runners, which are created inside the jest.mock factory below
const mockBench: {
  runs: BenchRun[];
  esClient?: ElasticsearchClient;
  msearchMs: number[];
} = { runs: [], msearchMs: [] };

jest.mock('../queries/task_claiming', () => {
  const actual = jest.requireActual('../queries/task_claiming');
  return {
    ...actual,
    TaskClaiming: jest.fn().mockImplementation((opts: TaskClaimingOpts) => {
      const definitions: Record<string, unknown> = {};
      for (const name of mockBenchTypeNames) {
        definitions[`_fair_${name}`] = {
          title: `Fairness bench ${name}`,
          description: '',
          createTaskRunner: ({ taskInstance }: { taskInstance: ConcreteTaskInstance }) => ({
            run: async () => {
              const params = taskInstance.params as {
                durationMs?: number;
                spawnActions?: number;
                actionDurationMs?: number;
              };
              const durationMs = params.durationMs ?? 0;
              mockBench.runs.push({
                type: name,
                id: taskInstance.id,
                dueAt: new Date(taskInstance.scheduledAt).getTime(),
                startedAt: Date.now(),
                durationMs,
              });
              await new Promise((resolve) => setTimeout(resolve, durationMs));
              if (params.spawnActions && mockBench.esClient) {
                const now = new Date();
                await mockInjectBulk(
                  mockBench.esClient,
                  Array.from({ length: params.spawnActions }, () => ({
                    id: uuidV4(),
                    taskType: '_fair_A',
                    params: { durationMs: params.actionDurationMs ?? 300 },
                    state: {},
                    runAt: now,
                    enabled: true,
                    scheduledAt: now,
                    attempts: 0,
                    status: 'idle',
                    startedAt: null,
                    retryAt: null,
                    ownerId: null,
                  }))
                );
              }
              return { state: {} };
            },
          }),
        };
      }
      opts.definitions.registerTaskDefinitions(definitions as never);
      return new actual.TaskClaiming(opts);
    }),
  };
});

// the mock factory cannot reference imports directly, so it goes through this indirection
const mockInjectBulk = (esClient: ElasticsearchClient, tasks: unknown[]) =>
  injectTaskBulk(esClient, tasks as ConcreteTaskInstance[]);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]);
}

const waits = (runs: BenchRun[]) => runs.map((run) => run.startedAt - run.dueAt);
const summary = (values: number[]) => ({
  count: values.length,
  p50: percentile(values, 50),
  p95: percentile(values, 95),
  max: values.length ? Math.round(Math.max(...values)) : null,
});

function buildTask(
  taskType: string,
  params: Record<string, unknown>,
  extra: Partial<ConcreteTaskInstance> = {}
): ConcreteTaskInstance {
  const now = new Date();
  return {
    id: uuidV4(),
    taskType: `${TYPE_PREFIX}${taskType}`,
    params,
    state: {},
    runAt: now,
    scheduledAt: now,
    enabled: true,
    attempts: 0,
    status: TaskStatus.Idle,
    startedAt: null,
    retryAt: null,
    ownerId: null,
    ...extra,
  } as ConcreteTaskInstance;
}

const describeBench = BENCH ? describe : describe.skip;

describeBench(`claim fairness bench (${MODE})`, () => {
  let esServer: TestElasticsearchUtils;
  let kibanaServer: TestKibanaUtils;
  let esClient: ElasticsearchClient;

  const seed = async (taskType: string, count: number, params: Record<string, unknown>) => {
    const batchSize = 1000;
    for (let i = 0; i < count; i += batchSize) {
      await injectTaskBulk(
        esClient,
        Array.from({ length: Math.min(batchSize, count - i) }, () => buildTask(taskType, params))
      );
    }
  };

  const reset = async () => {
    await esClient.deleteByQuery({
      index: TASK_INDEX,
      query: { prefix: { 'task.taskType': TYPE_PREFIX } },
      refresh: true,
      conflicts: 'proceed',
      wait_for_completion: true,
    });
    // let in-flight tasks finish before the next scenario
    await sleep(3000);
    mockBench.runs = [];
    mockBench.msearchMs = [];
  };

  const dueBacklog = async (taskType: string) => {
    const { count } = await esClient.count({
      index: TASK_INDEX,
      query: {
        bool: {
          filter: [
            { term: { 'task.taskType': `${TYPE_PREFIX}${taskType}` } },
            { term: { 'task.status': 'idle' } },
            { range: { 'task.runAt': { lte: 'now' } } },
          ],
        },
      },
    });
    return count;
  };

  const perType = (runs: BenchRun[]) => {
    const byType: Record<string, BenchRun[]> = {};
    for (const run of runs) (byType[run.type] ??= []).push(run);
    return Object.fromEntries(
      Object.entries(byType)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([type, typeRuns]) => [type, summary(waits(typeRuns))])
    );
  };

  // 1. a flood of one type, and a single task of another type that becomes due 3s later
  async function scenario1() {
    await seed('X', 300, { durationMs: 2000 });
    await sleep(3000);
    await seed('Y', 1, { durationMs: 2000 });
    const deadline = Date.now() + 90_000;
    while (!mockBench.runs.some((run) => run.type === 'Y') && Date.now() < deadline) {
      await sleep(200);
    }
    const y = mockBench.runs.find((run) => run.type === 'Y');
    return {
      yWaitMs: y ? y.startedAt - y.dueAt : `not started in 90s`,
      xRunsStartedBeforeY: y
        ? mockBench.runs.filter((run) => run.type === 'X' && run.startedAt <= y.startedAt).length
        : mockBench.runs.filter((run) => run.type === 'X').length,
    };
  }

  // 2. three floods and a type that trickles one task per second
  async function scenario2() {
    for (const type of ['X', 'Z', 'W']) await seed(type, 200, { durationMs: 2000 });
    const windowMs = 40_000;
    const start = Date.now();
    let injected = 0;
    while (Date.now() - start < windowMs) {
      await seed('Y', 1, { durationMs: 500 });
      injected++;
      await sleep(1000);
    }
    const runs = mockBench.runs;
    const yRuns = runs.filter((run) => run.type === 'Y');
    return {
      yInjected: injected,
      yStarted: yRuns.length,
      yWaitMs: summary(waits(yRuns)),
      floodRunsCompleted: Object.fromEntries(
        ['X', 'Z', 'W'].map((type) => [type, runs.filter((run) => run.type === type).length])
      ),
    };
  }

  // 3. one type that needs twice the capacity, next to eleven types with an occasional task
  async function scenario3() {
    const windowMs = 40_000;
    const start = Date.now();
    let tick = 0;
    while (Date.now() - start < windowMs) {
      await seed('P', 20, { durationMs: 1000 });
      if (tick % 5 === 0) {
        for (const type of numbered('S', 11)) await seed(type, 1, { durationMs: 200 });
      }
      tick++;
      await sleep(1000);
    }
    const runs = mockBench.runs;
    const workSeconds = (list: BenchRun[]) =>
      list.reduce((sum, run) => sum + run.durationMs, 0) / 1000;
    const pRuns = runs.filter((run) => run.type === 'P');
    return {
      perTypeWaitMs: perType(runs),
      pWorkerShare: Number((workSeconds(pRuns) / (workSeconds(runs) || 1)).toFixed(2)),
    };
  }

  // 4. rule-like recurring tasks, each run creates action tasks of type A
  async function scenario4() {
    for (const type of numbered('R', 8)) {
      await injectTaskBulk(
        esClient,
        Array.from({ length: 5 }, () =>
          buildTask(
            type,
            { durationMs: 500, spawnActions: 3, actionDurationMs: 300 },
            { schedule: { interval: '5s' } }
          )
        )
      );
    }
    const windowMs = 60_000;
    const start = Date.now();
    const backlog: number[] = [];
    while (Date.now() - start < windowMs) {
      backlog.push(await dueBacklog('A'));
      await sleep(2000);
    }
    const runs = mockBench.runs;
    const ruleRuns = runs.filter((run) => run.type.startsWith('R'));
    return {
      actionWaitMs: summary(waits(runs.filter((run) => run.type === 'A'))),
      ruleDriftMs: summary(waits(ruleRuns)),
      ruleRuns: ruleRuns.length,
      actionRuns: runs.filter((run) => run.type === 'A').length,
      actionBacklogMax: Math.max(...backlog),
      actionBacklogLast: backlog[backlog.length - 1],
      actionBacklogSamples: backlog,
    };
  }

  // 5. cost of the claim search with a large backlog spread over few or many types
  async function scenario5() {
    const result: Record<string, unknown> = {};
    for (const typeCount of [5, 50]) {
      await reset();
      const types = numbered('T', typeCount);
      for (const type of types)
        await seed(type, Math.floor(20_000 / typeCount), { durationMs: 100 });
      mockBench.msearchMs = [];
      await sleep(20_000);
      result[`${typeCount} types, 20000 due tasks`] = {
        claimSearchMs: summary(mockBench.msearchMs),
        runsInWindow: mockBench.runs.length,
      };
    }
    return result;
  }

  const scenarios: Record<string, () => Promise<unknown>> = {
    '1': scenario1,
    '2': scenario2,
    '3': scenario3,
    '4': scenario4,
    '5': scenario5,
  };

  beforeAll(async () => {
    const setup = await setupTestServers({
      xpack: {
        task_manager: {
          claim_strategy: 'mget',
          capacity: CAPACITY,
          poll_interval: POLL_INTERVAL,
          unsafe: {
            exclude_task_types: ['[A-Za-z]*'],
            ...(MODE === 'none' ? {} : { claim_fairness: MODE }),
          },
        },
      },
    });
    esServer = setup.esServer;
    kibanaServer = setup.kibanaServer;
    esClient = kibanaServer.coreStart.elasticsearch.client.asInternalUser;
    mockBench.esClient = esClient;

    const originalMsearch = TaskStore.prototype.msearch;
    jest.spyOn(TaskStore.prototype, 'msearch').mockImplementation(async function (
      this: TaskStore,
      ...args: Parameters<TaskStore['msearch']>
    ) {
      const started = performance.now();
      try {
        return await originalMsearch.apply(this, args);
      } finally {
        mockBench.msearchMs.push(performance.now() - started);
      }
    });
    await fs.mkdir(path.join(OUTPUT, MODE), { recursive: true });
  }, 300_000);

  afterAll(async () => {
    if (esClient) await reset();
    if (kibanaServer) await kibanaServer.stop();
    if (esServer) await esServer.stop();
  }, 300_000);

  for (const name of SCENARIOS) {
    it(`scenario ${name} (${MODE})`, async () => {
      await reset();
      const started = Date.now();
      const result = await scenarios[name]();
      const out = {
        mode: MODE,
        scenario: name,
        capacity: CAPACITY,
        pollIntervalMs: POLL_INTERVAL,
        tookMs: Date.now() - started,
        result,
      };
      await fs.writeFile(
        path.join(OUTPUT, MODE, `scenario-${name}.json`),
        JSON.stringify(out, null, 2)
      );
      process.stdout.write(`claim fairness ${MODE} scenario ${name}: ${JSON.stringify(result)}\n`);
    }, 600_000);
  }
});
