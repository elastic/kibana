/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActivityRecord } from '../../common/activity';
import type { ActivityLog } from '../lib/activity/activity_log';

/** An activity log that keeps what was recorded and what was flushed, for tests to assert on. */
export class InMemoryActivityLog implements ActivityLog {
  /** Recorded and not flushed yet. */
  public readonly pending: ActivityRecord[] = [];
  /** Flushed, in the order recorded. */
  public readonly flushed: ActivityRecord[] = [];

  public record(entry: ActivityRecord): void {
    this.pending.push(entry);
  }

  public async flush(): Promise<void> {
    this.flushed.push(...this.pending.splice(0));
  }
}
