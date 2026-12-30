/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpHandler } from '@kbn/core/public';
import type { ToolingLog } from '@kbn/tooling-log';
import type { WorkflowExecutionDto } from '@kbn/workflows';
import {
  RULE_TUNING_WORKER_ID,
  bindRuleTuningWorker,
  withRestoredRuleTuningWorker,
} from './worker_identity';
import {
  drainBindTick,
  findDispatchedSweepId,
  runRuleTuningToApprovalGate,
  runRuleTuningWorkflow,
  startWorkerSweep,
} from './workflow_task';

const WORKFLOW_ID = `${RULE_TUNING_WORKER_ID}-default`;

/**
 * Minimal stand-in for the stack: the workers route, the service-account directory and the
 * installed workflow document. `honorsBinding: false` models the defect this suite guards
 * against — a PATCH that is accepted but never renders `run_as` into the workflow.
 */
const stackFetch = ({
  honorsBinding,
  enabled = false,
  reservedRole = true,
}: {
  honorsBinding: boolean;
  enabled?: boolean;
  reservedRole?: boolean;
}) => {
  const worker = {
    id: RULE_TUNING_WORKER_ID,
    enabled,
    workflowId: WORKFLOW_ID as string | null,
    settingsRevision: 3 as number | null,
    settings: {} as { serviceAccountId?: string },
  };
  let runAs: string | undefined;
  const calls: Array<{
    method: string;
    url: string;
    body?: {
      name?: string;
      roles?: string[];
      enabled?: boolean;
      settings?: { serviceAccountId?: string };
    };
  }> = [];

  const fetch = jest.fn(async (url: string, options: { method?: string; body?: string } = {}) => {
    const method = options.method ?? 'GET';
    const body = options.body ? JSON.parse(options.body) : undefined;
    calls.push({ method, url, body });
    if (url === '/internal/security/service_account') {
      return method === 'GET'
        ? { serviceAccounts: [] }
        : { id: 'sa-1', name: body.name, enabled: true, assumable: true };
    }
    if (url.startsWith('/api/security/role/') && method === 'GET') {
      if (!reservedRole) throw Object.assign(new Error('Not Found'), { status: 404 });
      return { metadata: { _reserved: true } };
    }
    if (url === '/internal/alertzero/workers' && method === 'GET') return { workers: [worker] };
    if (url === `/internal/alertzero/workers/${RULE_TUNING_WORKER_ID}` && method === 'PATCH') {
      worker.enabled = body.enabled;
      worker.settings = { serviceAccountId: body.settings.serviceAccountId };
      if (honorsBinding) runAs = body.settings.serviceAccountId;
      return {};
    }
    if (url === `/api/workflows/workflow/${WORKFLOW_ID}`) {
      return { definition: { settings: runAs ? { run_as: runAs } : {} } };
    }
    throw new Error(`unexpected ${method} ${url}`);
  });
  return { fetch: fetch as unknown as HttpHandler, calls };
};

describe('bindRuleTuningWorker', () => {
  it('creates the service account, binds it through the workers route and returns the workflow id', async () => {
    const { fetch, calls } = stackFetch({ honorsBinding: true });

    await expect(bindRuleTuningWorker(fetch)).resolves.toEqual({
      workflowId: WORKFLOW_ID,
      enabledByBind: true,
    });

    const patch = calls.find(({ method }) => method === 'PATCH');
    expect(patch?.body).toMatchObject({
      enabled: true,
      settingsRevision: 3,
      settings: { serviceAccountId: 'sa-1', extras: { fpCountThreshold: 2 } },
    });
    expect(
      calls.find(({ method, url }) => method === 'POST' && url.includes('service_account'))?.body
    ).toMatchObject({ name: 'alertzero_rule_tuning', roles: ['alertzero_rule_tuning'] });
    expect(calls.some(({ method }) => method === 'PUT')).toBe(false);
  });

  it('refuses to create the account when Elasticsearch has no built-in worker role', async () => {
    const { fetch, calls } = stackFetch({ honorsBinding: true, reservedRole: false });

    await expect(bindRuleTuningWorker(fetch)).rejects.toThrow(
      /no built-in "alertzero_rule_tuning" role/
    );
    expect(calls.some(({ method }) => method === 'POST')).toBe(false);
  });

  it('reports the bind as not enabling when the worker was already enabled', async () => {
    const { fetch } = stackFetch({ honorsBinding: true, enabled: true });

    await expect(bindRuleTuningWorker(fetch)).resolves.toEqual({
      workflowId: WORKFLOW_ID,
      enabledByBind: false,
    });
  });

  it('throws when the installed worker has no settings.run_as after the bind', async () => {
    const { fetch } = stackFetch({ honorsBinding: false });

    await expect(bindRuleTuningWorker(fetch)).rejects.toThrow(/no matching settings\.run_as/);
  });
});

describe('drainBindTick', () => {
  const log = { info: jest.fn(), warning: jest.fn() } as unknown as ToolingLog;
  const LIST_URL = `/api/workflows/workflow/${WORKFLOW_ID}/executions`;
  const SINCE = Date.parse('2026-10-10T10:00:00.000Z');
  const AFTER = '2026-10-10T10:00:05.000Z';
  const BEFORE = '2026-10-10T09:00:00.000Z';

  /**
   * `listed` is what the worker's execution history returns for the all-statuses poll. The
   * non-terminal poll behind `cancelStaleExecutions` reports one active execution per
   * workflow until it is cancelled.
   */
  const executionsFetch = (listed: Array<{ triggeredBy: string; startedAt: string }>) => {
    const active = new Map<string, number>([[WORKFLOW_ID, 1]]);
    const cancelled: string[] = [];
    const fetch = jest.fn(
      async (url: string, options: { method?: string; query?: { statuses: string[] } } = {}) => {
        const cancel = /\/api\/workflows\/workflow\/(.+)\/executions\/cancel$/.exec(url);
        if (cancel) {
          cancelled.push(cancel[1]);
          active.set(cancel[1], 0);
          return {};
        }
        if (url === LIST_URL && options.query?.statuses.includes('completed')) {
          return { results: listed };
        }
        const list = /\/api\/workflows\/workflow\/(.+)\/executions$/.exec(url);
        if (list) return { results: Array(active.get(list[1]) ?? 0).fill({}) };
        throw new Error(`unexpected ${options.method ?? 'GET'} ${url}`);
      }
    );
    return { fetch: fetch as unknown as HttpHandler, cancelled };
  };

  const drain = (fetch: HttpHandler) =>
    drainBindTick({
      fetch,
      log,
      workerWorkflowId: WORKFLOW_ID,
      pollIntervalMs: 1,
      since: SINCE,
      timeoutMs: 20,
    });

  it('cancels the scheduled tick the bind fired, along with what it started', async () => {
    const { fetch, cancelled } = executionsFetch([{ triggeredBy: 'scheduled', startedAt: AFTER }]);

    await drain(fetch);

    expect(cancelled).toContain(WORKFLOW_ID);
  });

  it('fails closed when no scheduled tick ever shows up', async () => {
    const { fetch, cancelled } = executionsFetch([]);

    await expect(drain(fetch)).rejects.toThrow(/fired no scheduled tick/);
    expect(cancelled).toEqual([]);
  });

  it('ignores manual executions of the worker', async () => {
    const { fetch } = executionsFetch([{ triggeredBy: 'manual', startedAt: AFTER }]);

    await expect(drain(fetch)).rejects.toThrow(/fired no scheduled tick/);
  });

  it('ignores a scheduled execution left over from before the bind', async () => {
    const { fetch } = executionsFetch([{ triggeredBy: 'scheduled', startedAt: BEFORE }]);

    await expect(drain(fetch)).rejects.toThrow(/fired no scheduled tick/);
  });
});

describe('findDispatchedSweepId', () => {
  const dispatcher = (steps: unknown[]) =>
    ({ stepExecutions: steps }) as unknown as WorkflowExecutionDto;

  it('reads the execution id the bound worker emitted from run_rule_tuning', () => {
    expect(
      findDispatchedSweepId(
        dispatcher([{ stepId: 'run_rule_tuning', output: { executionId: 'sweep-1' } }])
      )
    ).toBe('sweep-1');
  });

  it('returns undefined until the dispatch step has run', () => {
    expect(findDispatchedSweepId(dispatcher([{ stepId: 'other' }]))).toBeUndefined();
    expect(findDispatchedSweepId(dispatcher([{ stepId: 'run_rule_tuning' }]))).toBeUndefined();
  });
});

describe('startWorkerSweep', () => {
  const log = { info: jest.fn(), warning: jest.fn() } as unknown as ToolingLog;

  /** The bind routes come from `stackFetch`; the execution routes are modelled here. */
  const sweepStack = ({ enabled }: { enabled: boolean }) => {
    const stack = stackFetch({ honorsBinding: true, enabled });
    const events: string[] = [];
    const active = new Map<string, number>();
    const fetch = jest.fn(
      async (url: string, options: { method?: string; query?: { statuses: string[] } } = {}) => {
        const method = options.method ?? 'GET';
        if (url === `/api/workflows/workflow/${WORKFLOW_ID}/run`) {
          events.push('run');
          return { workflowExecutionId: 'dispatcher-1' };
        }
        if (url === '/api/workflows/executions/dispatcher-1') {
          return {
            status: 'running',
            stepExecutions: [{ stepId: 'run_rule_tuning', output: { executionId: 'sweep-1' } }],
          };
        }
        const cancel = /\/api\/workflows\/workflow\/(.+)\/executions\/cancel$/.exec(url);
        if (cancel) {
          events.push(`cancel:${cancel[1]}`);
          active.set(cancel[1], 0);
          return {};
        }
        const list = /\/api\/workflows\/workflow\/(.+)\/executions$/.exec(url);
        if (list) {
          if (options.query?.statuses.includes('completed')) {
            events.push('list-history');
            // The tick the enable fired, stamped after the bind began.
            return {
              results: [
                {
                  triggeredBy: 'scheduled',
                  startedAt: new Date(Date.now() + 1_000).toISOString(),
                },
              ],
            };
          }
          return { results: Array(active.get(list[1]) ?? 0).fill({}) };
        }
        if (method === 'PATCH') events.push('bind');
        return stack.fetch(url, options as never);
      }
    );
    active.set(WORKFLOW_ID, 1);
    return { fetch: fetch as unknown as HttpHandler, events };
  };

  it('drains the tick the enable fired before it runs the worker itself', async () => {
    const { fetch, events } = sweepStack({ enabled: false });

    await startWorkerSweep({ fetch, log, pollIntervalMs: 1 });

    expect(events.indexOf('bind')).toBeLessThan(events.indexOf(`cancel:${WORKFLOW_ID}`));
    expect(events.indexOf(`cancel:${WORKFLOW_ID}`)).toBeLessThan(events.indexOf('run'));
  });

  it('does not wait for a tick when the worker was already enabled', async () => {
    const { fetch, events } = sweepStack({ enabled: true });

    await startWorkerSweep({ fetch, log, pollIntervalMs: 1 });

    expect(events).not.toContain('list-history');
    expect(events).toContain('run');
  });
});

describe('withRestoredRuleTuningWorker', () => {
  const log = { warning: jest.fn() } as unknown as ToolingLog;

  const workerStore = (initial: { enabled: boolean; serviceAccountId?: string }) => {
    const worker = {
      id: RULE_TUNING_WORKER_ID,
      enabled: initial.enabled,
      settingsRevision: 3,
      settings: {
        autonomy: 'manual',
        scheduleInterval: '24h',
        serviceAccountId: initial.serviceAccountId,
        extras: { analysisWindowDays: 30 },
      } as Record<string, unknown>,
    };
    const patches: Array<{
      enabled?: boolean;
      settingsRevision?: number;
      settings?: Record<string, unknown>;
    }> = [];
    let refuse = false;
    const fetch = jest.fn(async (_url: string, options: { method?: string; body?: string }) => {
      if (options.method !== 'PATCH') return { workers: [structuredClone(worker)] };
      if (refuse) throw new Error('restore refused');
      const body = JSON.parse(options.body!);
      patches.push(body);
      if (body.settings) {
        expect(body.settingsRevision).toBe(worker.settingsRevision);
        worker.settings = body.settings;
        worker.settingsRevision += 1;
      }
      if (body.enabled !== undefined) worker.enabled = body.enabled;
      return {};
    });
    const bind = () => {
      worker.enabled = true;
      worker.settingsRevision += 1;
      worker.settings = { autonomy: 'assisted', scheduleInterval: '999d', serviceAccountId: 'sa' };
    };
    return {
      fetch: fetch as unknown as HttpHandler,
      worker,
      patches,
      bind,
      refuseWrites: () => (refuse = true),
    };
  };

  it('disables before it restores the previous interval', async () => {
    const store = workerStore({ enabled: false });

    await withRestoredRuleTuningWorker({ fetch: store.fetch, log }, async () => store.bind());

    expect(store.patches[0]).toEqual({ enabled: false });
    expect(store.worker.enabled).toBe(false);
    expect(store.worker.settings).toMatchObject({
      autonomy: 'manual',
      scheduleInterval: '24h',
      serviceAccountId: null,
      extras: { analysisWindowDays: 30 },
    });
  });

  it('restores the settings of a worker that was already enabled after a failed use', async () => {
    const store = workerStore({ enabled: true, serviceAccountId: 'sa' });
    const failure = new Error('test failed');

    await expect(
      withRestoredRuleTuningWorker({ fetch: store.fetch, log }, async () => {
        store.bind();
        throw failure;
      })
    ).rejects.toBe(failure);
    expect(store.worker.enabled).toBe(true);
    expect(store.worker.settings.scheduleInterval).toBe('24h');
  });

  it('writes nothing when the worker was not touched', async () => {
    const store = workerStore({ enabled: false });

    await withRestoredRuleTuningWorker({ fetch: store.fetch, log }, async () => {});

    expect(store.patches).toEqual([]);
  });

  it('fails the run when the restore fails', async () => {
    const store = workerStore({ enabled: false });

    await expect(
      withRestoredRuleTuningWorker({ fetch: store.fetch, log }, async () => {
        store.bind();
        store.refuseWrites();
      })
    ).rejects.toThrow(/Failed to restore worker.*restore refused/);
  });

  it('warns on a failed restore without hiding the test failure', async () => {
    const store = workerStore({ enabled: false });
    const failure = new Error('test failed');

    await expect(
      withRestoredRuleTuningWorker({ fetch: store.fetch, log }, async () => {
        store.bind();
        store.refuseWrites();
        throw failure;
      })
    ).rejects.toBe(failure);
    expect(log.warning).toHaveBeenCalledWith(expect.stringContaining('restore refused'));
  });
});

describe('runRuleTuningToApprovalGate execution ids', () => {
  const log = { info: jest.fn(), warning: jest.fn() } as unknown as ToolingLog;

  const stuckStack = () => {
    const stack = stackFetch({ honorsBinding: true, enabled: true });
    const fetch = jest.fn(async (url: string, options: { method?: string } = {}) => {
      if (url === `/api/workflows/workflow/${WORKFLOW_ID}/run`) {
        return { workflowExecutionId: 'dispatcher-1' };
      }
      if (url === '/api/workflows/executions/dispatcher-1') {
        return {
          status: 'running',
          stepExecutions: [{ stepId: 'run_rule_tuning', output: { executionId: 'sweep-1' } }],
        };
      }
      if (url === '/api/workflows/executions/sweep-1') return { status: 'running' };
      if (url === '/api/workflows/executions/review-1') {
        return { id: 'review-1', status: 'running', stepExecutions: [] };
      }
      if (url.endsWith('/executions')) {
        const query = (options as { query?: { statuses: string[] } }).query;
        return query?.statuses.includes('completed')
          ? {
              results: [
                { id: 'review-1', status: 'running', startedAt: new Date(Date.now() + 1000) },
              ],
            }
          : { results: [] };
      }
      return stack.fetch(url, options as never);
    });
    return fetch as unknown as HttpHandler;
  };

  it.each([
    ['approval gate', runRuleTuningToApprovalGate],
    ['auto-approve', runRuleTuningWorkflow],
  ])('reports the run ids before the %s harness gives up', async (_name, run) => {
    const ids: string[] = [];

    // One harness throws on a stuck run and the other returns it as unmeasured.
    await run({
      fetch: stuckStack(),
      log,
      maxWaitMs: 20,
      pollIntervalMs: 5,
      onExecution: (id) => ids.push(id),
    }).catch(() => {});
    expect(new Set(ids)).toEqual(new Set(['dispatcher-1', 'sweep-1', 'review-1']));
  });
});
