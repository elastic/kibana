/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { inject, injectable } from 'inversify';

import type { IRetryService } from '../retry_service/types';
import type { LoggerServiceContract } from '../logger_service/logger_service';
import { LoggerServiceToken } from '../logger_service/logger_service';
import { ALERTING_LOG_CODES } from '../../errors/error_codes';
import { StartupRetryServiceToken } from '../retry_service/tokens';

export interface IResourceInitializer {
  initialize(): Promise<void>;
}

export interface WaitForResourcesOptions {
  /** Stops waiting when aborted, rejecting with the signal's reason. Initialization keeps running. */
  signal?: AbortSignal;
}

interface ResourceState {
  initializer?: IResourceInitializer;
  initializationPromise?: Promise<void>;
  error?: Error;
  status: 'not_started' | 'pending' | 'ready' | 'failed';
}

export interface ResourceManagerContract {
  registerResource(key: string, initializer: IResourceInitializer): void;
  startInitialization(options?: { resourceKeys?: string[] }): void;
  waitForResources(keys: readonly string[], options?: WaitForResourcesOptions): Promise<void>;
  isReady(key: string): boolean;
  /** The error the resource failed with, or `undefined` unless it failed. */
  getInitializationError(key: string): Error | undefined;
  ensureResourceReady(key: string): Promise<void>;
}

@injectable()
export class ResourceManager implements ResourceManagerContract {
  private readonly resources = new Map<string, ResourceState>();
  private readonly logger: LoggerServiceContract;

  constructor(
    @inject(LoggerServiceToken) loggerService: LoggerServiceContract,
    @inject(StartupRetryServiceToken) private readonly retryService: IRetryService
  ) {
    this.logger = loggerService.forSubsystem('resources');
  }

  /**
   * Register a resource initializer instance, keyed by a unique name.
   *
   * A resource can later be initialized either at startup (via `startInitialization()`)
   * or on-demand (via `ensureResourceReady()`).
   */
  public registerResource(key: string, initializer: IResourceInitializer): void {
    const existing = this.resources.get(key);
    if (
      existing?.status === 'pending' ||
      existing?.status === 'ready' ||
      existing?.status === 'failed'
    ) {
      throw new Error(
        `ResourceManager: cannot register resource [${key}] after initialization has started`
      );
    }

    this.resources.set(key, {
      status: 'not_started',
      initializer,
    });
  }

  /**
   * Trigger async initialization for a set of resources (or all currently registered ones).
   *
   * This is intended to be called during plugin setup to kick off initialization, while
   * consumers await readiness later (Ready Promise / Async Initializer pattern).
   */
  public startInitialization({ resourceKeys }: { resourceKeys?: string[] } = {}): void {
    const keysToStart = resourceKeys ?? Array.from(this.resources.keys());
    for (const key of keysToStart) {
      // Fire-and-forget: initialization errors must NOT become unhandled rejections
      // (which would crash Kibana). The error is still stored on the resource state,
      // and consumers will fail fast when calling `waitForResources()` / `ensureResourceReady()`.
      void this.initResource(key).catch(() => {
        this.logger.debug({
          message: 'Resource initialization failed',
          labels: { resource: key },
        });
      });
    }
  }

  /**
   * Wait until the given resources are ready. Resources that are not listed cannot delay or fail
   * the caller.
   *
   * If a listed resource permanently fails, this rejects (fail-fast) with the stored error.
   */
  public async waitForResources(
    keys: readonly string[],
    { signal }: WaitForResourcesOptions = {}
  ): Promise<void> {
    if (signal?.aborted) {
      throw signal.reason;
    }

    const ready = Promise.all(keys.map((key) => this.ensureResourceReady(key)));

    if (!signal) {
      await ready;
      return;
    }

    let onAbort = () => {};
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
    });

    try {
      await Promise.race([ready, aborted]);
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  public isReady(key: string): boolean {
    return this.resources.get(key)?.status === 'ready';
  }

  public getInitializationError(key: string): Error | undefined {
    const state = this.resources.get(key);
    return state?.status === 'failed' ? state.error : undefined;
  }

  /**
   * Ensure a resource is ready. If it has never been started, this starts it and awaits completion.
   *
   * If the resource permanently fails (even after retries), this rejects quickly for all callers.
   */
  public async ensureResourceReady(key: string): Promise<void> {
    await this.initResource(key);
  }

  private async initResource(key: string): Promise<void> {
    const state = this.resources.get(key);

    if (!state?.initializer) {
      throw new Error(`ResourceManager: resource [${key}] is not registered`);
    }

    if (state.status === 'ready') {
      return;
    }

    if (state.status === 'failed') {
      const err =
        state.error ?? new Error(`ResourceManager: resource [${key}] failed to initialize`);
      throw err;
    }

    if (state.status === 'pending' && state.initializationPromise) {
      await state.initializationPromise;
      return;
    }

    state.status = 'pending';

    state.initializationPromise = this.retryService
      .retry(() => state.initializer!.initialize(), {
        logger: this.logger.withLabels({ resource: key }),
      })
      .then(() => {
        state.status = 'ready';
        this.logger.debug({
          message: 'Resource is ready',
          labels: { resource: key },
        });
      })
      .catch((err) => {
        state.status = 'failed';
        state.error = err;

        this.logger.error({
          error: err,
          code: ALERTING_LOG_CODES.RESOURCES_BOOTSTRAP_FAILED,
          labels: { resource: key },
        });

        throw state.error;
      });

    await state.initializationPromise;
  }
}
