/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { LockManagerService } from '@kbn/lock-manager';
import { isLockAcquisitionError } from '@kbn/lock-manager';
import { LOCK_ID_RESOURCE_INSTALLER } from '../../common/constants';
import { SLOResourcesNotInstalled } from '../errors';
import type { RetryOptions } from '../utils/retry';
import { isAbortError } from '../utils/with_deadline';
import { DEFAULT_RETRY_OPTIONS, REQUEST_RETRY_OPTIONS } from '../utils/retry';
import type { ResourceInstaller } from './resource_installer';
import type { RoundingSchedule } from './sli_rounding_schedule/rounding_schedule';

const LOCK_RETRY_INTERVAL_MS = 2_000;
// Bounds how long a caller waits while another process installs the resources.
const LOCK_WAIT_TIMEOUT_MS = 30_000;
const INSTALL_FAILED_MESSAGE = 'SLO resources are not installed yet, try again later';
const LOCK_WAIT_TIMEOUT_MESSAGE = 'SLO resources are being installed by another process';

interface ResourceInstallStateDependencies {
  installerFactory: (retryOptions: RetryOptions) => Promise<ResourceInstaller>;
  lockManager: Pick<LockManagerService, 'withLock'>;
  logger: Logger;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

// What runs while this node holds the install lock.
type LockedOperation<T> = (installer: ResourceInstaller, signal?: AbortSignal) => Promise<T>;

// `acquired` is false when another process held the lock and the operation did not run.
type LockedResult<T> = { acquired: true; value: T } | { acquired: false };

// Keeps the errors of a caller's callback apart from the install errors wrapped under the lock.
type CallbackOutcome<T> = { value: T } | { error: unknown };

const installAll: LockedOperation<void> = (installer, signal) => installer.install(signal);

/** Tracks, per Kibana node, whether the SLO shared resources are installed, and installs them on demand. */
export class ResourceInstallState {
  private installed = false;
  private inFlight?: Promise<void>;

  constructor(private readonly dependencies: ResourceInstallStateDependencies) {}

  // Defaults to request-bounded retries; a caller joining an in-flight install waits on that install's retries.
  public async ensureInstalled(retryOptions: RetryOptions = REQUEST_RETRY_OPTIONS): Promise<void> {
    if (this.installed) {
      return;
    }

    this.inFlight ??= this.waitForLockAndRun(retryOptions, installAll)
      .then(() => {
        this.installed = true;
      })
      .finally(() => {
        this.inFlight = undefined;
      });

    return this.inFlight;
  }

  /** Installs once without waiting for the lock; returns false when another process holds it. */
  public async reconcile(
    retryOptions: RetryOptions = DEFAULT_RETRY_OPTIONS,
    signal?: AbortSignal
  ): Promise<boolean> {
    try {
      const { acquired } = await this.runUnderLock(retryOptions, installAll, signal);
      if (acquired) {
        this.installed = true;
      }
      return acquired;
    } catch (err) {
      // Shared resources may be gone: stop trusting the cached success so API calls re-check.
      this.installed = false;
      throw err;
    }
  }

  /**
   * Waits for the install lock like ensureInstalled, then runs the callback while this node holds it.
   * The callback gets `applyRoundingSchedule`, which converges the SLI index rounding schedule and the
   * routing pipeline toward the saved rounding and returns the schedule; it uses the given clock, read
   * under the lock, or reads one. Throws SLOResourcesNotInstalled,
   * without running the callback, when the lock stays held by another process. Errors of the callback
   * itself are rethrown as they are.
   */
  public async runWithInstallLock<T>(
    callback: (applyRoundingSchedule: (now?: Date) => Promise<RoundingSchedule>) => Promise<T>,
    retryOptions: RetryOptions = REQUEST_RETRY_OPTIONS
  ): Promise<T> {
    const outcome = await this.waitForLockAndRun<CallbackOutcome<T>>(
      retryOptions,
      async (installer, signal) => {
        try {
          return {
            value: await callback((now) => this.applyRoundingSchedule(installer, signal, now)),
          };
        } catch (error) {
          return { error };
        }
      }
    );
    if ('error' in outcome) {
      throw outcome.error;
    }
    return outcome.value;
  }

  // An install failure: the detail stays in the logs, API clients only get a generic message.
  private async applyRoundingSchedule(
    installer: ResourceInstaller,
    signal?: AbortSignal,
    now?: Date
  ): Promise<RoundingSchedule> {
    try {
      return await installer.installRoundingSchedule(signal, now);
    } catch (err) {
      if (signal?.aborted && isAbortError(err)) {
        throw err;
      }
      this.dependencies.logger.warn(`Failed to install SLO resources: ${err.message}`);
      throw new SLOResourcesNotInstalled(INSTALL_FAILED_MESSAGE);
    }
  }

  private async waitForLockAndRun<T>(
    retryOptions: RetryOptions,
    operation: LockedOperation<T>
  ): Promise<T> {
    // Monotonic clock: a wall-clock jump must not shorten or extend the lock wait.
    const deadline = performance.now() + LOCK_WAIT_TIMEOUT_MS;
    for (;;) {
      const result = await this.runWithinLockWait(retryOptions, operation, deadline);
      if (result.acquired) {
        return result.value;
      }
      if (performance.now() >= deadline) {
        throw new SLOResourcesNotInstalled(LOCK_WAIT_TIMEOUT_MESSAGE);
      }
      this.dependencies.logger.debug(
        'SLO resources are being installed by another process, retrying'
      );
      await sleep(LOCK_RETRY_INTERVAL_MS);
    }
  }

  // The deadline bounds only the wait for the lock: once this node holds it, the operation runs to completion.
  private runWithinLockWait<T>(
    retryOptions: RetryOptions,
    operation: LockedOperation<T>,
    deadline: number
  ): Promise<LockedResult<T>> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lockWaitExpired = false;
    const expired = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => {
          lockWaitExpired = true;
          reject(new SLOResourcesNotInstalled(LOCK_WAIT_TIMEOUT_MESSAGE));
        },
        Math.max(deadline - performance.now(), 0)
      );
    });
    const attempt = this.runUnderLock(retryOptions, operation, undefined, {
      onLockAcquired: () => {
        clearTimeout(timer);
        // An abandoned attempt that acquires the lock late must not install.
        if (lockWaitExpired || performance.now() >= deadline) {
          throw new SLOResourcesNotInstalled(LOCK_WAIT_TIMEOUT_MESSAGE);
        }
      },
    });
    return Promise.race([attempt, expired]).finally(() => clearTimeout(timer));
  }

  // Does not run the operation when another process holds the lock. Installing again after that process
  // is done is cheap: up-to-date resources are skipped.
  private async runUnderLock<T>(
    retryOptions: RetryOptions,
    operation: LockedOperation<T>,
    signal?: AbortSignal,
    { onLockAcquired }: { onLockAcquired?: () => void } = {}
  ): Promise<LockedResult<T>> {
    const { installerFactory, lockManager } = this.dependencies;
    try {
      const installer = await installerFactory(retryOptions);
      const value = await lockManager.withLock(LOCK_ID_RESOURCE_INSTALLER, () => {
        onLockAcquired?.();
        return operation(installer, signal);
      });
      return { acquired: true, value };
    } catch (err) {
      if (isLockAcquisitionError(err)) {
        return { acquired: false };
      }
      // A cancellation is not an install failure: callers handle it separately. ES can also raise an
      // abort error on its own (e.g. maxResponseSize), which is a real failure.
      if (err instanceof SLOResourcesNotInstalled || (signal?.aborted && isAbortError(err))) {
        throw err;
      }
      // The detail stays in the logs; API clients only get a generic message.
      this.dependencies.logger.warn(`Failed to install SLO resources: ${err.message}`);
      throw new SLOResourcesNotInstalled(INSTALL_FAILED_MESSAGE);
    }
  }
}
