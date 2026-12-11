/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { timeoutSignal, withTimeout } from '@kbn/std';

export const REAPER_INTERRUPTED = new Error('Stale binding cleanup interrupted');

/** Combines signals into one that aborts with the first of them. Call `dispose` when done. */
export const anySignal = (signals: AbortSignal[]): { signal: AbortSignal; dispose: () => void } => {
  const controller = new AbortController();
  const listeners = signals.map((signal) => {
    const abort = () => controller.abort(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
    return () => signal.removeEventListener('abort', abort);
  });
  return { signal: controller.signal, dispose: () => listeners.forEach((remove) => remove()) };
};

/**
 * Limits outstanding calls across all runs of one reaper. A call keeps its slot until it settles,
 * even after its caller stopped waiting for it.
 */
export class StaleBindingReaperWork {
  private readonly stopping = new AbortController();
  private readonly deletesDrained = Promise.withResolvers<void>();
  private readonly queue: Array<() => void> = [];
  private active = 0;
  private deletes = 0;

  constructor(private readonly limit: number) {}

  public get stopSignal(): AbortSignal {
    return this.stopping.signal;
  }

  /** How many callers are waiting for a slot. */
  public get waiting(): number {
    return this.queue.length;
  }

  /**
   * Waits for a free slot, then runs `call`. The time limit starts once the call has its slot.
   * Rejects with {@link REAPER_INTERRUPTED} when `signal` aborts or the work stops first, and with a
   * timeout error when the time limit runs out first. The call itself only stops if it uses the
   * signal it is given.
   */
  async run<T>(
    signal: AbortSignal,
    call: (callSignal: AbortSignal) => Promise<T>,
    timeoutMs?: number
  ): Promise<T> {
    await this.acquire(signal);
    this.releaseIfStopped(signal);
    let combined: ReturnType<typeof anySignal> | undefined;
    const timeout = timeoutMs === undefined ? undefined : timeoutSignal(timeoutMs);
    try {
      combined = anySignal(
        timeout ? [signal, this.stopSignal, timeout] : [signal, this.stopSignal]
      );
      const callSignal = combined.signal;
      const stopped = Promise.withResolvers<never>();
      callSignal.addEventListener(
        'abort',
        () =>
          stopped.reject(
            signal.aborted || this.stopSignal.aborted
              ? REAPER_INTERRUPTED
              : new Error(`timed out after ${timeoutMs}ms`)
          ),
        { once: true }
      );
      return await Promise.race([this.hold(() => call(callSignal)), stopped.promise]);
    } finally {
      combined?.dispose();
      timeout?.dispose();
    }
  }

  /** Waits for a free slot, then sends a delete and waits for it, even if `signal` aborts. */
  async sendDelete<T>(signal: AbortSignal, call: () => Promise<T>): Promise<T> {
    await this.acquire(signal);
    this.releaseIfStopped(signal);
    this.deletes++;
    try {
      return await this.hold(call);
    } finally {
      this.deletes--;
      if (this.deletes === 0 && this.stopSignal.aborted) {
        this.deletesDrained.resolve();
      }
    }
  }

  /** Refuses new work, then waits up to five seconds for sent deletes. Returns how many are left. */
  async stop(): Promise<number> {
    this.stopping.abort();
    if (this.deletes > 0) {
      await withTimeout({ promise: this.deletesDrained.promise, timeoutMs: 5000 });
    }
    return this.deletes;
  }

  private async acquire(signal: AbortSignal): Promise<void> {
    if (signal.aborted || this.stopSignal.aborted) {
      throw REAPER_INTERRUPTED;
    }
    if (this.active < this.limit) {
      this.active++;
      return;
    }

    const granted = Promise.withResolvers<void>();
    const stopListening = () => {
      signal.removeEventListener('abort', onAbort);
      this.stopSignal.removeEventListener('abort', onAbort);
    };
    const grant = () => {
      stopListening();
      granted.resolve();
    };
    const onAbort = () => {
      stopListening();
      this.queue.splice(this.queue.indexOf(grant), 1);
      granted.reject(REAPER_INTERRUPTED);
    };
    this.queue.push(grant);
    signal.addEventListener('abort', onAbort, { once: true });
    this.stopSignal.addEventListener('abort', onAbort, { once: true });
    await granted.promise;
  }

  /**
   * Gives the slot back and throws when the run or the work stopped after the caller got its slot
   * but before the caller resumed.
   */
  private releaseIfStopped(signal: AbortSignal): void {
    if (signal.aborted || this.stopSignal.aborted) {
      this.release();
      throw REAPER_INTERRUPTED;
    }
  }

  private release(): void {
    // A freed slot goes straight to the next waiter, so `active` stays the same.
    const next = this.queue.shift();
    if (next) next();
    else this.active--;
  }

  private async hold<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } finally {
      this.release();
    }
  }
}
