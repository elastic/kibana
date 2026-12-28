/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { withSpan } from '@kbn/apm-utils';
import type { CoreSetup, CoreStart, Logger } from '@kbn/core/server';
import { EntityPairDataClientBundle } from './entity_pair_data_client_bundle';
import type { ExecutionsIoClient } from './executions_io/executions_io_data_client';
import { ExecutionsIoEntityLifecycle } from './executions_io/executions_io_entity_lifecycle';
import { WorkflowExecutionStorageStoppedError } from './workflow_execution_storage_stopped_error';
import type {
  DataClient,
  DataClientBundle,
  ExecutionStorageSource,
  StepExecutionsDataClient,
  WorkflowExecutionsDataClient,
} from '../types';

/** How long `stop()` waits for in-flight storage calls before closing. Under core's 15s plugin stop. */
const DEFAULT_STORAGE_DRAIN_TIMEOUT_MS = 10_000;

export interface DeferredDataClientBundleDeps {
  source: ExecutionStorageSource;
  dataRetention: string;
  logger: Logger;
  /** How long `stop()` waits for in-flight calls. Default is 10s. Tests pass a short value. */
  drainTimeoutMs?: number;
}

export class DeferredDataClientBundle implements DataClientBundle {
  private dataClientBundle: EntityPairDataClientBundle;
  private readonly io: ExecutionsIoEntityLifecycle;
  private source: ExecutionStorageSource;
  private generation = 0;
  private switchChain: Promise<void> = Promise.resolve();
  private initialStart: Promise<void> | undefined;
  private setupPromise: Promise<void> | undefined;
  private coreStart: CoreStart | undefined;
  private stopped = false;
  /** False once `stop()` starts. New client calls reject; calls already entered are drained. */
  private accepting = true;
  private pendingOperations = 0;
  private drainResolvers: Array<() => void> = [];
  private stopPromise: Promise<void> | undefined;
  private pendingBundle: EntityPairDataClientBundle | undefined;
  /** Resolves for the backend that is active. An aborted startup init does not reject it. */
  private ready: Promise<void>;
  private markReady!: () => void;
  private failReady!: (error: unknown) => void;
  private readySettled = false;

  constructor(private readonly deps: DeferredDataClientBundleDeps) {
    this.source = deps.source;
    this.io = new ExecutionsIoEntityLifecycle({
      ...deps,
      // Reads step input and output from the configured step store. bulkCreate also
      // upserts them here until the next serverless release. Those calls happen
      // inside an IO operation that is already tracked, so this client must not
      // take the shutdown gate again.
      stepExecutionsDataClient: () => this.createIoStepDataClient(),
    });
    this.dataClientBundle = this.createDataClientBundle(deps.source);
    this.ready = this.createReady();
  }

  /** Registers both storage backends and the IO client once. Later switches only start the selected storage. */
  initSetup(coreSetup: CoreSetup): Promise<void> {
    if (!this.setupPromise) {
      const plain = new EntityPairDataClientBundle('plain_index', this.deps);
      const dataStream = new EntityPairDataClientBundle('data_stream', this.deps);
      this.setupPromise = Promise.all([
        plain.initSetup(coreSetup),
        dataStream.initSetup(coreSetup),
        this.io.initSetup(coreSetup),
      ]).then(() => undefined);
    }
    return this.setupPromise;
  }

  initStart(coreStart: CoreStart): Promise<void> {
    if (!this.setupPromise) {
      throw new Error('initSetup must be called first');
    }

    this.coreStart = coreStart;

    if (this.initialStart) {
      return this.initialStart;
    }

    const bundle = this.dataClientBundle;
    const setupPromise = this.setupPromise;
    const run = setupPromise.then(() =>
      Promise.all([bundle.initStart(coreStart), this.io.initStart(coreStart)]).then(() => undefined)
    );
    this.initialStart = run;
    void run.then(
      () => {
        if (this.dataClientBundle === bundle) {
          this.markReady();
        }
      },
      (error: unknown) => {
        if (this.dataClientBundle === bundle && !this.stopped && this.accepting) {
          this.failReady(error);
        }
      }
    );
    return run;
  }

  /**
   * Stops accepting new storage calls, waits for calls already in flight, then closes storage.
   * A second call awaits the same shutdown.
   */
  stop(): Promise<void> {
    if (this.stopPromise === undefined) {
      this.stopPromise = this.drainAndStop();
    }
    return this.stopPromise;
  }

  /** Points deferred workflow and step clients at `source`. The IO client stays. */
  switchSource(source: ExecutionStorageSource): Promise<void> {
    return this.enqueue(() => this.applySource(source));
  }

  createWorkflowDataClient(): WorkflowExecutionsDataClient {
    return this.deferClient(() => this.dataClientBundle.createWorkflowDataClient());
  }

  createStepDataClient(): StepExecutionsDataClient {
    return this.deferClient(() => this.dataClientBundle.createStepDataClient());
  }

  /** Step client used by the IO lifecycle. Nested inside a tracked IO call. */
  private createIoStepDataClient(): StepExecutionsDataClient {
    return this.deferClient(() => this.dataClientBundle.createStepDataClient(), {
      tracked: false,
    });
  }

  createIoDataClient(): ExecutionsIoClient {
    if (!this.initialStart) {
      throw new Error('initStart must be called before creating data clients');
    }

    let resolved: ExecutionsIoClient | undefined;
    const get = (): Promise<ExecutionsIoClient> =>
      this.ready.then(() => {
        if (this.stopped) {
          throw new WorkflowExecutionStorageStoppedError();
        }
        if (resolved === undefined) {
          resolved = this.io.createClient();
        }
        return resolved;
      });
    const call = <T>(
      method: string,
      operation: (client: ExecutionsIoClient) => Promise<T>
    ): Promise<T> =>
      this.trackCall(() =>
        get().then((client) => withSpan(`ExecutionsIo.${method}`, () => operation(client)))
      );

    return {
      getByIds: (ids, options) => call('getByIds', (client) => client.getByIds(ids, options)),
      bulkCreate: (request) => call('bulkCreate', (client) => client.bulkCreate(request)),
    };
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const run = this.switchChain.then(task);
    this.switchChain = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private async applySource(source: ExecutionStorageSource): Promise<void> {
    if (this.stopped || !this.accepting || source === this.source) {
      return;
    }

    const next = this.createDataClientBundle(source);
    if (this.coreStart) {
      this.pendingBundle = next;
      try {
        await next.initStart(this.coreStart);
      } finally {
        if (this.pendingBundle === next) {
          this.pendingBundle = undefined;
        }
      }
    }

    if (this.stopped || !this.accepting) {
      await next.stop();
      return;
    }

    const previous = this.dataClientBundle;
    this.dataClientBundle = next;
    this.source = source;
    this.generation += 1;
    this.markReady();
    await previous.stop();
  }

  private createDataClientBundle(source: ExecutionStorageSource): EntityPairDataClientBundle {
    return new EntityPairDataClientBundle(source, this.deps);
  }

  private createReady(): Promise<void> {
    this.readySettled = false;
    const ready = new Promise<void>((resolve, reject) => {
      this.markReady = () => {
        if (!this.readySettled) {
          this.readySettled = true;
          resolve();
        }
      };
      this.failReady = (error: unknown) => {
        if (!this.readySettled) {
          this.readySettled = true;
          reject(error);
        }
      };
    });
    void ready.catch(() => undefined);
    return ready;
  }

  private deferClient<TExecution extends { id: string }>(
    factory: () => DataClient<TExecution>,
    gate: { tracked?: boolean } = {}
  ): DataClient<TExecution> {
    if (!this.initialStart) {
      throw new Error('initStart must be called before creating data clients');
    }

    let resolved: DataClient<TExecution> | undefined;
    let resolvedGeneration = -1;
    const get = (): Promise<{ client: DataClient<TExecution>; source: ExecutionStorageSource }> => {
      return this.ready.then(() => {
        if (this.stopped) {
          throw new WorkflowExecutionStorageStoppedError();
        }
        const source = this.source;
        const client =
          resolved !== undefined && resolvedGeneration === this.generation ? resolved : factory();
        resolved = client;
        resolvedGeneration = this.generation;
        return { client, source };
      });
    };
    const tracked = gate.tracked !== false;
    const call = <T>(
      method: string,
      operation: (client: DataClient<TExecution>) => Promise<T>
    ): Promise<T> => {
      const run = () =>
        get().then(({ client, source }) =>
          withSpan(`DataClientBundle(${source}).${method}`, () => operation(client))
        );
      return tracked ? this.trackCall(run) : run();
    };

    return {
      search: (request) => call('search', (client) => client.search(request)),
      count: (request) => call('count', (client) => client.count(request)),
      getByIds: (ids, options) => call('getByIds', (client) => client.getByIds(ids, options)),
      bulk: (request) => call('bulk', (client) => client.bulk(request)),
      deleteByQuery: (request) => call('deleteByQuery', (client) => client.deleteByQuery(request)),
      refresh: () => call('refresh', (client) => client.refresh()),
    };
  }

  /** Rejects calls that start after `stop()`. Counts calls that have already entered. */
  private trackCall<T>(start: () => Promise<T>): Promise<T> {
    if (!this.accepting) {
      return Promise.reject(new WorkflowExecutionStorageStoppedError());
    }
    this.pendingOperations += 1;
    return start().finally(() => {
      this.pendingOperations -= 1;
      if (this.pendingOperations === 0) {
        const resolvers = this.drainResolvers.splice(0);
        for (const resolve of resolvers) {
          resolve();
        }
      }
    });
  }

  private async drainAndStop(): Promise<void> {
    this.accepting = false;
    // A call still waiting for startup is counted as in flight, and nothing else
    // will settle it. Reject it before the drain so shutdown does not wait out the timeout.
    this.failReady(new WorkflowExecutionStorageStoppedError());
    if (this.pendingOperations > 0) {
      const drained = await this.waitForDrain(
        this.deps.drainTimeoutMs ?? DEFAULT_STORAGE_DRAIN_TIMEOUT_MS
      );
      if (!drained) {
        this.deps.logger.warn(
          `Stopping workflow execution storage with ${this.pendingOperations} operation(s) still in flight`
        );
      }
    }

    this.stopped = true;
    const pending = this.pendingBundle?.stop() ?? Promise.resolve();
    const current = this.dataClientBundle.stop();
    await Promise.all([pending, current, this.io.stop()]);
  }

  /** Resolves true when in-flight calls finish, false when `timeoutMs` elapses first. */
  private waitForDrain(timeoutMs: number): Promise<boolean> {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (drained: boolean) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve(drained);
      };
      const timer = setTimeout(() => finish(false), timeoutMs);
      this.drainResolvers.push(() => finish(true));
    });
  }
}
