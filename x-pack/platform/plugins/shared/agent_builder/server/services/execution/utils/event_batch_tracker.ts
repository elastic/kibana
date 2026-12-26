/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Retains the confirmed batch count when event persistence rejects without returning a summary. */
export class EventBatchTracker {
  private createdBatchCount = 0;

  readonly onBatchCreated = (batchCount: number): void => {
    this.createdBatchCount = batchCount;
  };

  public get failureOptions(): { batchCount?: number } {
    return this.createdBatchCount > 0 ? { batchCount: this.createdBatchCount } : {};
  }
}
