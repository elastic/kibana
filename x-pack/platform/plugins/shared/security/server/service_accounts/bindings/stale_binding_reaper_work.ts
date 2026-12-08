/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { withTimeout } from '@kbn/std';

export const REAPER_INTERRUPTED = new Error('Stale binding cleanup interrupted');
export const REAPER_AT_CAPACITY = new Error('Stale binding cleanup at capacity');

export const isReaperInterruption = (error: unknown): boolean =>
  error === REAPER_INTERRUPTED || error === REAPER_AT_CAPACITY;

/** Limits outstanding calls across all runs of one reaper, including calls their runner stopped waiting for. */
export class StaleBindingReaperWork {
  private readonly stopping = new AbortController();
  private readonly deletesDrained = Promise.withResolvers<void>();
  private active = 0;
  private deletes = 0;

  constructor(private readonly limit: number) {}

  public get stopSignal(): AbortSignal {
    return this.stopping.signal;
  }

  availableSlots(signal: AbortSignal): number {
    if (this.stopSignal.aborted || signal.aborted) {
      throw REAPER_INTERRUPTED;
    }
    if (this.active >= this.limit) {
      throw REAPER_AT_CAPACITY;
    }
    return this.limit - this.active;
  }

  async readOrBackfill<T>(signal: AbortSignal, call: () => Promise<T>): Promise<T> {
    this.availableSlots(signal);
    const aborted = Promise.withResolvers<never>();
    const onAbort = () => aborted.reject(REAPER_INTERRUPTED);
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      // Only the wait ends on abort. dispatch holds the slot until the underlying call settles.
      return await Promise.race([this.dispatch(call), aborted.promise]);
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  async sendDelete<T>(signal: AbortSignal, call: () => Promise<T>): Promise<T> {
    this.availableSlots(signal);
    this.deletes++;
    try {
      return await this.dispatch(call);
    } finally {
      this.deletes--;
      if (this.deletes === 0 && this.stopSignal.aborted) {
        this.deletesDrained.resolve();
      }
    }
  }

  async stop(): Promise<number> {
    this.stopping.abort();
    if (this.deletes > 0) {
      await withTimeout({ promise: this.deletesDrained.promise, timeoutMs: 5000 });
    }
    return this.deletes;
  }

  private async dispatch<T>(call: () => Promise<T>): Promise<T> {
    this.active++;
    try {
      return await call();
    } finally {
      this.active--;
    }
  }
}
